/**
 * The signed-in user's mutes: their NIP-51 mute list (kind 10000), loaded once per
 * session when a screen that filters first needs it (useMuteFilter), kept in memory only and
 * cleared on sign-out. Items this App adds are private (encrypted to the user's own key), so the
 * muted person cannot see it; items other apps made public stay public. The loading, queueing and
 * sign-out rules are the shared ones (own-list-store.ts).
 */
import { create } from 'zustand';
import { MUTE_LIST_KIND, type OwnList, type OwnListDeps, type Tag } from '@/lib/nostr/lists/own-list';
import { HASHTAG, muteRules, NO_MUTES, normalizeHashtag, normalizeMuteText, type MuteRules } from '@/lib/nostr/lists/mute';
import { defaultListDeps, listMessageKey, ownListSlice, type ListErrorCode, type OwnListState } from './own-list-store';

/** The kinds of mute this App shows and adds (NIP-51 kind 10000) */
export const MUTE_ITEM_NAMES = ['p', 't', 'word', 'e'] as const;
export type MuteItemName = (typeof MUTE_ITEM_NAMES)[number];

export interface MuteEntry {
  name: MuteItemName;
  value: string;
  /** The tag as stored (removing it removes this one) */
  tag: Tag;
  /** In the encrypted part (this App's); false: a public item another app added */
  private: boolean;
}

export interface MuteView {
  entries: MuteEntry[];
  rules: MuteRules;
  /** The private part cannot be read here: only the public items count and can be removed */
  locked: boolean;
}

const EMPTY: MuteView = { entries: [], rules: NO_MUTES, locked: false };

export function muteMessageKey(code: ListErrorCode, saving = false): string {
  return listMessageKey('mutes', code, saving);
}

/** The key of an item in `pending` */
export function muteKey(name: string, value: string): string {
  return `${name}:${value}`;
}

/** An item as this App writes it: words NFKC and lower case, hashtags without `#` (NIP-24) */
export function muteItem(name: MuteItemName, value: string): Tag {
  if (name === 'word') return ['word', normalizeMuteText(value).trim()];
  if (name === 't') return ['t', normalizeHashtag(value)];
  return [name, value];
}

/**
 * Why a typed word or hashtag cannot be muted: `empty` (nothing left once normalized), `hashtag`
 * (a hashtag holds letters, digits and `_` only, so one with spaces or symbols would never match)
 */
export function muteInputError(name: 'word' | 't', value: string): 'empty' | 'hashtag' | null {
  const item = muteItem(name, value)[1];
  if (!item) return 'empty';
  if (name === 't' && !HASHTAG.test(item)) return 'hashtag';
  return null;
}

export function muteView(list: OwnList): MuteView {
  const entries: MuteEntry[] = [];
  const seen = new Set<string>();
  const add = (tag: Tag, isPrivate: boolean) => {
    const [name, value] = tag;
    if (!(MUTE_ITEM_NAMES as readonly string[]).includes(name) || !value) return;
    const key = muteKey(name, value);
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({ name: name as MuteItemName, value, tag, private: isPrivate });
  };
  for (const tag of list.publicTags) add(tag, false);
  for (const tag of list.privateTags ?? []) add(tag, true);
  return { entries, rules: muteRules([...list.publicTags, ...(list.privateTags ?? [])]), locked: list.privateTags === null };
}

interface MuteState extends OwnListState<MuteView> {
  /** Accounts the user chose to show anyway on this visit (their profile's "Show posts") */
  revealed: string[];
  /** Add a private mute. Throws ListError ('locked' when the private part cannot be read), SignerError. */
  mute: (pubkey: string, name: MuteItemName, value: string) => Promise<void>;
  /** Remove an item, public or private (all its copies) */
  unmute: (pubkey: string, name: MuteItemName, value: string) => Promise<void>;
  reveal: (target: string) => void;
}

let deps: OwnListDeps = defaultListDeps;

/** Tests only */
export function setMuteDeps(next: OwnListDeps | null): void {
  deps = next ?? defaultListDeps;
}

export const useMuteStore = create<MuteState>()((set, get) => {
  const core = ownListSlice<MuteView>({ kind: MUTE_LIST_KIND, project: muteView, empty: EMPTY, deps: () => deps }, set, get);
  return {
    ...core,
    revealed: [],
    mute: async (pubkey, name, value) => {
      const item = muteItem(name, value);
      if (!item[1] || (name === 't' && !HASHTAG.test(item[1]))) throw new Error(`Not a ${name === 't' ? 'hashtag' : 'word'} that can be muted`);
      await core.change(pubkey, [muteKey(item[0], item[1])], () => ({ add: item }));
    },
    unmute: async (pubkey, name, value) => {
      await core.change(pubkey, [muteKey(name, value)], () => ({ remove: [[name, value]] }));
    },
    reveal: (target) => set((s) => (s.revealed.includes(target) ? {} : { revealed: [...s.revealed, target] })),
    reset: () => {
      core.reset();
      set({ revealed: [] });
    },
  };
});
