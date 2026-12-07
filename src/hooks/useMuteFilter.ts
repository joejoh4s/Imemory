'use client';

/**
 * The signed-in user's mutes for a screen that filters: loads the mute list once per
 * session and gives a function that says why an item is muted, or null. It is null for everything
 * on the server, during hydration, before the list is loaded and when it cannot be loaded, so a
 * server-rendered page shows its content to everyone and hides muted items once the list is in.
 * The viewer's own posts and comments are never hidden; an account shown anyway on this visit
 * (`reveal`) is not muted as an account, but its posts can still be by word, hashtag or thread.
 *
 * The same filter hides the accounts the viewer blocks (reason `blocked`, never shown
 * on a click), from the viewer's block list (blockStore), so a block takes effect on the screen at
 * once; the server leaves them out of what it sends a moment later, and accounts that block the
 * viewer too (src/lib/blocks/read-filter.ts).
 */
import { useEffect, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useViewerPubkey } from '@/hooks/useViewerPubkey';
import { useMuteStore } from '@/stores/muteStore';
import { useBlockStore } from '@/stores/blockStore';
import { muteReason, type Mutable, type MuteReason, type MuteRules } from '@/lib/nostr/lists/mute';
import type { NostrImagePost } from '@/types/nostr';

export type HideReason = MuteReason | 'blocked';
export type MuteFilter = (item: Mutable) => HideReason | null;

/** Loads the viewer's mute list (once) and returns the viewer and the rules (null until loaded) */
export function useMuteRules(): { viewer: string | null; rules: MuteRules | null; revealed: readonly string[] } {
  const viewer = useViewerPubkey();
  const { ready, rules, revealed, load } = useMuteStore(
    useShallow((s) => ({ ready: s.pubkey === viewer && s.status === 'ready', rules: s.view.rules, revealed: s.revealed, load: s.load })),
  );
  useEffect(() => {
    if (!viewer) return;
    const s = useMuteStore.getState();
    if (s.pubkey !== viewer || s.status === 'idle') void load(viewer);
  }, [viewer, load]);
  return { viewer, rules: viewer && ready ? rules : null, revealed };
}

/** Loads the viewer's block list (once) and returns the accounts they block (empty until loaded) */
export function useBlockedAccounts(): { viewer: string | null; blocked: ReadonlySet<string> | null } {
  const viewer = useViewerPubkey();
  const { ready, blocked, load } = useBlockStore(useShallow((s) => ({ ready: s.pubkey === viewer && s.status === 'ready', blocked: s.blocked, load: s.load })));
  useEffect(() => {
    if (!viewer) return;
    const s = useBlockStore.getState();
    if (s.pubkey !== viewer || s.status === 'idle') void load(viewer);
  }, [viewer, load]);
  const set = useMemo(() => new Set(blocked), [blocked]);
  return { viewer, blocked: viewer && ready ? set : null };
}

/** The filter for `viewer` (see the file comment); nothing is hidden without a viewer, or before a list is loaded */
export function makeMuteFilter(
  viewer: string | null,
  rules: MuteRules | null,
  revealed: readonly string[],
  blocked: ReadonlySet<string> | null = null,
): MuteFilter {
  return (item) => {
    if (!viewer || item.pubkey === viewer) return null;
    if (item.pubkey && blocked?.has(item.pubkey)) return 'blocked';
    if (!rules) return null;
    const shown = item.pubkey && revealed.includes(item.pubkey);
    return muteReason(rules, shown ? { ...item, pubkey: null } : item);
  };
}

export function useMuteFilter(): MuteFilter {
  const { viewer, rules, revealed } = useMuteRules();
  const { blocked } = useBlockedAccounts();
  return useMemo(() => makeMuteFilter(viewer, rules, revealed, blocked), [viewer, rules, revealed, blocked]);
}

/** What the filter looks at in a post: its author, caption (mentions as shown), hashtags and its own thread */
export function postMutable(post: Pick<NostrImagePost, 'id' | 'pubkey' | 'content' | 'title' | 'hashtags' | 'mentions'>): Mutable {
  return {
    pubkey: post.pubkey,
    content: post.title ? `${post.title}\n${post.content ?? ''}` : post.content,
    hashtags: post.hashtags,
    threadIds: [post.id],
    mentions: post.mentions,
  };
}

/** `posts` without the muted ones (all of them until the list is loaded) */
export function useUnmutedPosts<T extends Pick<NostrImagePost, 'id' | 'pubkey' | 'content' | 'title' | 'hashtags' | 'mentions'>>(posts: T[], enabled = true): T[] {
  const filter = useMuteFilter();
  return useMemo(() => (enabled ? posts.filter((p) => filter(postMutable(p)) === null) : posts), [posts, enabled, filter]);
}
