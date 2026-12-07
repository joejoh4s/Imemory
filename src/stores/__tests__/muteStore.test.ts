/**
 * The mute store over the user's NIP-51 mute list (kind 10000).
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { v2 as nip44 } from 'nostr-tools/nip44';
import type { EventTemplate, NostrEvent } from 'nostr-tools';
import { MUTE_LIST_KIND, type OwnListDeps } from '@/lib/nostr/lists/own-list';
import { muteInputError, muteItem, muteMessageKey, setMuteDeps, useMuteStore } from '../muteStore';

const SK = generateSecretKey();
const PK = getPublicKey(SK);
const KEY = nip44.utils.getConversationKey(SK, PK);
const hex = (c: string) => c.repeat(64);

let stored: NostrEvent | null;
let clock: number;
const deps: OwnListDeps = {
  latest: vi.fn(async () => stored),
  encrypt: async (text) => nip44.encrypt(text, KEY),
  decrypt: vi.fn(async (text: string) => nip44.decrypt(text, KEY)),
  publish: vi.fn(async (t: EventTemplate) => {
    stored = finalizeEvent(t, SK);
    return { event: stored, platform: { ok: true } };
  }),
  now: () => clock++,
};

const privateItems = () => (stored?.content ? JSON.parse(nip44.decrypt(stored.content, KEY)) : []);

beforeEach(() => {
  stored = null;
  clock = 1_800_000_000;
  vi.clearAllMocks();
  setMuteDeps(deps);
  useMuteStore.getState().reset();
});
afterEach(() => setMuteDeps(null));

describe('mute store', () => {
  it('lists public and private items, with rules for both', async () => {
    stored = finalizeEvent({
      kind: MUTE_LIST_KIND, created_at: 1,
      content: nip44.encrypt(JSON.stringify([['word', 'spoiler'], ['t', 'food'], ['p', hex('a')]]), KEY),
      tags: [['p', hex('a')], ['e', hex('b')], ['relay', 'wss://x']],
    }, SK);
    await useMuteStore.getState().load(PK);
    const { view, status } = useMuteStore.getState();
    expect(status).toBe('ready');
    expect(view.locked).toBe(false);
    expect(view.entries.map((e) => [e.name, e.value, e.private])).toEqual([
      ['p', hex('a'), false], ['e', hex('b'), false], ['word', 'spoiler', true], ['t', 'food', true],
    ]);
    expect(view.rules.pubkeys.has(hex('a'))).toBe(true);
    expect(view.rules.threads.has(hex('b'))).toBe(true);
  });

  it('adds mutes as private items, normalized; the public tags stay as they were', async () => {
    stored = finalizeEvent({ kind: MUTE_LIST_KIND, created_at: 1, content: '', tags: [['p', hex('a')]] }, SK);
    const s = useMuteStore.getState();
    await s.mute(PK, 'p', hex('c'));
    await s.mute(PK, 'word', '  ＳＰＯＩＬＥＲ ');
    await s.mute(PK, 't', '#Food');
    await expect(s.mute(PK, 'word', '   ')).rejects.toThrow();
    await expect(s.mute(PK, 't', 'my tag')).rejects.toThrow();
    expect(stored!.tags).toEqual([['p', hex('a')]]);
    expect(privateItems()).toEqual([['p', hex('c')], ['word', 'spoiler'], ['t', 'food']]);
    expect(deps.publish).toHaveBeenCalledTimes(3);
    // Already muted, publicly: nothing signed
    await s.mute(PK, 'p', hex('a'));
    expect(deps.publish).toHaveBeenCalledTimes(3);
    expect(useMuteStore.getState().view.rules.words.map((w) => w.word)).toEqual(['spoiler']);
  });

  it('unmutes public and private items', async () => {
    stored = finalizeEvent({
      kind: MUTE_LIST_KIND, created_at: 1, content: nip44.encrypt(JSON.stringify([['p', hex('a')], ['word', 'x']]), KEY), tags: [['p', hex('a')]],
    }, SK);
    await useMuteStore.getState().unmute(PK, 'p', hex('a'));
    expect(stored!.tags).toEqual([]);
    expect(privateItems()).toEqual([['word', 'x']]);
    expect(useMuteStore.getState().view.rules.pubkeys.size).toBe(0);
  });

  it('an unreadable private part: only the public items count, nothing can be added, the ciphertext is kept', async () => {
    const old = 'b2xkIGZvcm1hdA==?iv=AAAAAAAAAAAAAAAAAAAAAA==';
    stored = finalizeEvent({ kind: MUTE_LIST_KIND, created_at: 1, content: old, tags: [['p', hex('a')], ['p', hex('b')]] }, SK);
    await useMuteStore.getState().load(PK);
    expect(useMuteStore.getState().view).toMatchObject({ locked: true });
    expect(deps.decrypt).not.toHaveBeenCalled();
    await expect(useMuteStore.getState().mute(PK, 'word', 'x')).rejects.toMatchObject({ code: 'locked' });
    await useMuteStore.getState().unmute(PK, 'p', hex('b'));
    expect(stored!.content).toBe(old);
    expect(stored!.tags).toEqual([['p', hex('a')]]);
  });

  it('shows an account anyway for this visit, forgotten on sign-out', async () => {
    useMuteStore.getState().reveal(hex('a'));
    useMuteStore.getState().reveal(hex('a'));
    expect(useMuteStore.getState().revealed).toEqual([hex('a')]);
    await useMuteStore.getState().mute(PK, 'p', hex('c'));
    useMuteStore.getState().reset();
    expect(useMuteStore.getState()).toMatchObject({ pubkey: null, status: 'idle', revealed: [], pending: [] });
    expect(useMuteStore.getState().view.entries).toEqual([]);
  });

  it('writes items the way NIP-51 and NIP-24 expect, and maps errors to its own messages', () => {
    expect(muteItem('t', '#Travel')).toEqual(['t', 'travel']);
    expect(muteItem('word', 'Ｂｉｇ News')).toEqual(['word', 'big news']);
    expect(muteItem('p', hex('a'))).toEqual(['p', hex('a')]);
    expect(muteInputError('t', '#旅行_2026')).toBeNull();
    expect(muteInputError('t', 'my tag')).toBe('hashtag');
    expect(muteInputError('t', 'c++')).toBe('hashtag');
    expect(muteInputError('t', '###')).toBe('empty');
    expect(muteInputError('word', '  ')).toBe('empty');
    expect(muteInputError('word', 'c++')).toBeNull();
    expect(muteMessageKey('relay')).toBe('mutes.errors.relay');
    expect(muteMessageKey('failed', true)).toBe('mutes.errors.not_saved');
    expect(muteMessageKey('timeout')).toBe('signer.errors.timeout');
  });
});
