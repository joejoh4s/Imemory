/**
 * The bookmark store over the user's NIP-51 bookmark list.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { v2 as nip44 } from 'nostr-tools/nip44';
import type { EventTemplate, NostrEvent } from 'nostr-tools';
import { RelayQueryError } from '@/lib/nostr/relay-query';
import { SignerError } from '@/lib/nostr/signer/core';
import { BOOKMARK_LIST_KIND, type OwnListDeps } from '@/lib/nostr/lists/own-list';
import { bookmarkedIds, bookmarkMessageKey, setBookmarkDeps, useBookmarkStore } from '../bookmarkStore';

const SK = generateSecretKey();
const PK = getPublicKey(SK);
const KEY = nip44.utils.getConversationKey(SK, PK);
const id = (c: string) => c.repeat(64);

let stored: NostrEvent | null;
let clock: number;
const deps: OwnListDeps = {
  latest: vi.fn(async () => stored),
  encrypt: async (text) => nip44.encrypt(text, KEY),
  decrypt: async (text) => nip44.decrypt(text, KEY),
  publish: vi.fn(async (t: EventTemplate) => {
    // A slow relay, so overlapping clicks would build on the same version if not queued
    await new Promise((r) => setTimeout(r, 5));
    stored = finalizeEvent(t, SK);
    return { event: stored, platform: { ok: true } };
  }),
  now: () => clock++,
};

beforeEach(() => {
  stored = null;
  clock = 1_800_000_000;
  setBookmarkDeps(deps);
  useBookmarkStore.getState().reset();
});
afterEach(() => setBookmarkDeps(null));

describe('bookmark store', () => {
  it('loads the list once and lists public then private e items, without duplicates', async () => {
    stored = finalizeEvent({
      kind: BOOKMARK_LIST_KIND, created_at: 1, content: nip44.encrypt(JSON.stringify([['e', id('b')], ['e', id('a')]]), KEY),
      tags: [['e', id('a')], ['a', '30023:x:y'], ['e', 'not-an-id']],
    }, SK);
    const { load } = useBookmarkStore.getState();
    await Promise.all([load(PK), load(PK)]);
    expect(useBookmarkStore.getState()).toMatchObject({ pubkey: PK, status: 'ready', view: [id('a'), id('b')] });
    expect(deps.latest).toHaveBeenCalledTimes(1);
  });

  it('toggles on and off, one change at a time', async () => {
    const { toggle } = useBookmarkStore.getState();
    const [first, second] = await Promise.all([toggle(PK, id('a')), toggle(PK, id('b'))]);
    expect([first, second]).toEqual([true, true]);
    expect(useBookmarkStore.getState().view).toEqual([id('a'), id('b')]);
    expect(JSON.parse(nip44.decrypt(stored!.content, KEY))).toEqual([['e', id('a')], ['e', id('b')]]);
    await expect(toggle(PK, id('a'))).resolves.toBe(false);
    expect(useBookmarkStore.getState().view).toEqual([id('b')]);
    expect(useBookmarkStore.getState().pending).toEqual([]);
  });

  it('records why loading failed', async () => {
    (deps.latest as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new RelayQueryError('wss://relay', 'timeout'));
    await useBookmarkStore.getState().load(PK);
    expect(useBookmarkStore.getState()).toMatchObject({ status: 'error', error: 'relay' });
    // A retry after an error loads again
    await useBookmarkStore.getState().load(PK);
    expect(useBookmarkStore.getState().status).toBe('ready');
  });

  it('a failed change leaves the list as it was and the next change still runs', async () => {
    (deps.publish as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new SignerError('rejected'));
    await expect(useBookmarkStore.getState().toggle(PK, id('a'))).rejects.toMatchObject({ code: 'rejected' });
    expect(useBookmarkStore.getState().view).toEqual([]);
    await expect(useBookmarkStore.getState().toggle(PK, id('a'))).resolves.toBe(true);
  });

  it('marks a post pending at the click, before the change runs', () => {
    void useBookmarkStore.getState().toggle(PK, id('a'));
    expect(useBookmarkStore.getState().pending).toEqual([id('a')]);
  });

  it('a change that finishes after sign-out writes nothing back', async () => {
    const toggling = useBookmarkStore.getState().toggle(PK, id('a'));
    useBookmarkStore.getState().reset();
    await toggling.catch(() => {});
    expect(useBookmarkStore.getState()).toMatchObject({ pubkey: null, status: 'idle', view: [], pending: [] });
  });

  it('starts again once from the newest list when the relay holds a newer one', async () => {
    (deps.publish as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      event: finalizeEvent({ kind: BOOKMARK_LIST_KIND, created_at: 1, tags: [], content: '' }, SK),
      platform: { ok: false, reason: 'blocked: a newer version of this list is stored' },
    });
    await expect(useBookmarkStore.getState().toggle(PK, id('a'))).resolves.toBe(true);
    expect(useBookmarkStore.getState().view).toEqual([id('a')]);
  });

  it('a load that read the list before a change finished does not bring the old view back', async () => {
    let release!: () => void;
    const old = finalizeEvent({ kind: BOOKMARK_LIST_KIND, created_at: 1, tags: [], content: '' }, SK);
    (deps.latest as ReturnType<typeof vi.fn>).mockImplementationOnce(() => new Promise((r) => { release = () => r(old); }));
    const loading = useBookmarkStore.getState().load(PK);
    await expect(useBookmarkStore.getState().toggle(PK, id('a'))).resolves.toBe(true);
    release();
    await loading;
    expect(useBookmarkStore.getState()).toMatchObject({ status: 'ready', view: [id('a')] });
  });

  it('removes several bookmarks in one list', async () => {
    await useBookmarkStore.getState().toggle(PK, id('a'));
    await useBookmarkStore.getState().toggle(PK, id('b'));
    await useBookmarkStore.getState().toggle(PK, id('c'));
    await useBookmarkStore.getState().removeMany(PK, [id('a'), id('c')]);
    expect(useBookmarkStore.getState().view).toEqual([id('b')]);
  });

  it('forgets everything on sign-out', async () => {
    await useBookmarkStore.getState().toggle(PK, id('a'));
    useBookmarkStore.getState().reset();
    expect(useBookmarkStore.getState()).toMatchObject({ pubkey: null, status: 'idle', view: [] });
  });

  it('maps codes to its own messages or the signer\'s', () => {
    expect(bookmarkMessageKey('unsupported')).toBe('bookmarks.errors.unsupported');
    expect(bookmarkMessageKey('relay')).toBe('bookmarks.errors.relay');
    expect(bookmarkMessageKey('rejected')).toBe('bookmarks.errors.rejected');
    expect(bookmarkMessageKey('timeout')).toBe('signer.errors.timeout');
    expect(bookmarkMessageKey('failed', true)).toBe('bookmarks.errors.not_saved');
    expect(bookmarkedIds({ kind: BOOKMARK_LIST_KIND, event: null, publicTags: [], privateTags: null })).toEqual([]);
  });
});
