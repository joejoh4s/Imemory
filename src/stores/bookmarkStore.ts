/**
 * The signed-in user's bookmarks: their NIP-51 bookmark list (kind 10003), loaded once per
 * session when a bookmark button or the Saved tab first needs it, kept in memory only and
 * cleared on sign-out. A bookmark is a private `e` item, encrypted to the user's own key.
 * The loading, queueing and sign-out rules are the shared ones (own-list-store.ts).
 */
import { create } from 'zustand';
import { BOOKMARK_LIST_KIND, type OwnList, type OwnListDeps } from '@/lib/nostr/lists/own-list';
import { defaultListDeps, listErrorCode, listMessageKey, ownListSlice, type ListErrorCode, type OwnListState } from './own-list-store';

export type BookmarkErrorCode = ListErrorCode;
export const bookmarkErrorCode = listErrorCode;

/** The message key for an error code (`saving`: the error came from a change) */
export function bookmarkMessageKey(code: BookmarkErrorCode, saving = false): string {
  return listMessageKey('bookmarks', code, saving);
}

/** The bookmarked event ids in list order (public items, then private ones; newest last) */
export function bookmarkedIds(list: OwnList): string[] {
  const ids: string[] = [];
  for (const tag of [...list.publicTags, ...(list.privateTags ?? [])]) {
    if (tag[0] === 'e' && /^[0-9a-f]{64}$/.test(tag[1] ?? '') && !ids.includes(tag[1])) ids.push(tag[1]);
  }
  return ids;
}

interface BookmarkState extends OwnListState<string[]> {
  /** Add or remove a bookmark; resolves to whether the post is bookmarked now. Throws. */
  toggle: (pubkey: string, postId: string) => Promise<boolean>;
  /** Remove several bookmarks in one new list (posts that are gone). Throws. */
  removeMany: (pubkey: string, postIds: string[]) => Promise<void>;
}

let deps: OwnListDeps = defaultListDeps;

/** Tests only */
export function setBookmarkDeps(next: OwnListDeps | null): void {
  deps = next ?? defaultListDeps;
}

export const useBookmarkStore = create<BookmarkState>()((set, get) => {
  const core = ownListSlice<string[]>({ kind: BOOKMARK_LIST_KIND, project: bookmarkedIds, empty: [], deps: () => deps }, set, get);
  return {
    ...core,
    toggle: async (pubkey, postId) => {
      const item = ['e', postId];
      const ids = await core.change(pubkey, [postId], (current) => (current.includes(postId) ? { remove: [item] } : { add: item }));
      return ids.includes(postId);
    },
    removeMany: async (pubkey, postIds) => {
      await core.change(pubkey, postIds, () => ({ remove: postIds.map((id) => ['e', id]) }));
    },
  };
});
