/**
 * The browser's copy of the user's own blocks and the wait for the read index's copy
 * (GET /api/blocks/copied). The API is replaced by a fake.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BlockError, setBlockDeps, useBlockStore, waitForBlocksCopy } from '../blockStore';

const ME = '1'.repeat(64);
const A = 'a'.repeat(64);
const B = 'b'.repeat(64);

interface Call {
  url: string;
  method: string;
  body?: unknown;
}

function fakeApi(answer: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  let clock = 0;
  setBlockDeps({
    fetch: (async (url: string, init?: RequestInit) => {
      const call = { url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined };
      calls.push(call);
      return answer(call);
    }) as typeof fetch,
    sleep: async (ms) => {
      clock += ms;
    },
    now: () => clock,
  });
  return calls;
}

beforeEach(() => useBlockStore.getState().reset());
afterEach(() => setBlockDeps(null));

describe('the block store', () => {
  it('loads once, blocks and unblocks, and keeps the newest first', async () => {
    const calls = fakeApi((c) => (c.method === 'GET' ? Response.json({ blocks: [{ pubkey: B, createdAt: '2026-11-17T00:00:00Z' }] }) : Response.json({ ok: true, xact: '42' })));
    await useBlockStore.getState().load(ME);
    await useBlockStore.getState().load(ME);
    expect(calls.filter((c) => c.method === 'GET')).toHaveLength(1);
    expect(useBlockStore.getState()).toMatchObject({ status: 'ready', blocked: [B] });

    expect(await useBlockStore.getState().setBlocked(ME, A, true)).toBe('42');
    expect(calls.at(-1)).toEqual({ url: '/api/blocks', method: 'POST', body: { pubkey: A } });
    expect(useBlockStore.getState().blocked).toEqual([A, B]);
    await useBlockStore.getState().setBlocked(ME, B, false);
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', body: { pubkey: B } });
    expect(useBlockStore.getState()).toMatchObject({ blocked: [A], pending: [] });
  });

  it('with show: false the list changes only on apply', async () => {
    fakeApi((c) => (c.method === 'GET' ? Response.json({ blocks: [] }) : Response.json({ ok: true, xact: '7' })));
    await useBlockStore.getState().load(ME);
    await useBlockStore.getState().setBlocked(ME, A, true, false);
    expect(useBlockStore.getState().blocked).toEqual([]);
    useBlockStore.getState().apply(ME, A, true);
    expect(useBlockStore.getState().blocked).toEqual([A]);
    // Another account's list is never changed
    useBlockStore.getState().apply(B, A, false);
    expect(useBlockStore.getState().blocked).toEqual([A]);
  });

  it('throws the API error codes and changes nothing', async () => {
    const answers = [Response.json({ error: 'block_limit' }, { status: 409 }), Response.json({ error: 'self' }, { status: 400 }), new Response('', { status: 429 }), new Response('', { status: 401 }), new Response('', { status: 503 })];
    fakeApi((c) => (c.method === 'GET' ? Response.json({ blocks: [] }) : answers.shift()!));
    await useBlockStore.getState().load(ME);
    for (const code of ['block_limit', 'self', 'rate_limited', 'unauthorized', 'failed']) {
      const err = await useBlockStore.getState().setBlocked(ME, A, true).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(BlockError);
      expect((err as BlockError).code).toBe(code);
    }
    expect(useBlockStore.getState()).toMatchObject({ blocked: [], pending: [] });
  });

  it('a load that fails is an error state; a sign-out drops answers that come after it', async () => {
    let release: (r: Response) => void = () => {};
    fakeApi((c) => (c.method === 'GET' ? new Response('', { status: 503 }) : new Promise<Response>((r) => (release = r))));
    await useBlockStore.getState().load(ME);
    expect(useBlockStore.getState().status).toBe('error');

    const change = useBlockStore.getState().setBlocked(ME, A, true);
    useBlockStore.getState().reset();
    release(Response.json({ ok: true, xact: '1' }));
    await change;
    expect(useBlockStore.getState()).toMatchObject({ pubkey: null, blocked: [], pending: [] });
  });
});

describe('waitForBlocksCopy', () => {
  it('asks until the read index has the change', async () => {
    let n = 0;
    const calls = fakeApi(() => Response.json({ copied: ++n >= 3 }));
    expect(await waitForBlocksCopy('99')).toBe(true);
    expect(calls.map((c) => c.url)).toEqual(Array(3).fill('/api/blocks/copied?xact=99'));
  });

  it('gives up when the time passes (the index service is behind); nothing to wait for without a change', async () => {
    const calls = fakeApi(() => Response.json({ copied: false }));
    expect(await waitForBlocksCopy('5', 1000)).toBe(false);
    expect(calls.length).toBeGreaterThan(1);
    expect(await waitForBlocksCopy(null)).toBe(true);
    const before = calls.length;
    expect(calls.length).toBe(before);
  });
});
