'use client';

/**
 * The owner's Saved tab: the bookmark list is a NIP-51 list encrypted to the user's own
 * key, so it is read in the browser (bookmarkStore) and the posts are asked for by id. Newest
 * bookmark first; each id is asked for once. Bookmarks whose post the read index no longer has
 * (deleted, removed) are counted, and can be removed from the list in one change.
 */
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { PostGrid } from '@/components/post/PostGrid/PostGrid';
import { Button } from '@/components/ui/Button/Button';
import { useViewerPubkey } from '@/hooks/useViewerPubkey';
import { useUIStore } from '@/stores/uiStore';
import { bookmarkErrorCode, bookmarkMessageKey, useBookmarkStore } from '@/stores/bookmarkStore';
import type { NostrImagePost } from '@/types/nostr';

const PAGE = 18;
/** GET /api/posts/by-ids takes at most this many ids */
const BY_IDS = 50;

async function fetchPosts(ids: string[]): Promise<Map<string, NostrImagePost | null>> {
  const found = new Map<string, NostrImagePost | null>(ids.map((id) => [id, null]));
  for (let i = 0; i < ids.length; i += BY_IDS) {
    const res = await fetch(`/api/posts/by-ids?ids=${ids.slice(i, i + BY_IDS).join(',')}`);
    if (!res.ok) throw new Error(String(res.status));
    for (const post of ((await res.json()) as { posts: NostrImagePost[] }).posts) found.set(post.id, post);
  }
  return found;
}

export function SavedPosts({ ownerPubkey }: { ownerPubkey: string }) {
  const t = useTranslations();
  const addToast = useUIStore((s) => s.addToast);
  const viewer = useViewerPubkey();
  const status = useBookmarkStore((s) => (s.pubkey === viewer ? s.status : 'idle'));
  const error = useBookmarkStore((s) => s.error);
  const ids = useBookmarkStore((s) => s.view);
  const pending = useBookmarkStore((s) => s.pending);
  const load = useBookmarkStore((s) => s.load);
  const removeMany = useBookmarkStore((s) => s.removeMany);
  const [shown, setShown] = useState(PAGE);
  /** Every post asked for so far: the post, or null when the read index does not have it */
  const [fetched, setFetched] = useState<Map<string, NostrImagePost | null>>(() => new Map());
  /** The ids whose request failed (shown until Retry) */
  const [failed, setFailed] = useState<string | null>(null);

  const isOwner = viewer !== null && viewer === ownerPubkey;

  useEffect(() => {
    if (isOwner) void load(ownerPubkey);
  }, [isOwner, ownerPubkey, load]);

  // Newest bookmark first
  const wanted = status === 'ready' ? [...ids].reverse().slice(0, shown) : [];
  const missing = wanted.filter((id) => !fetched.has(id)).join(',');
  const fetchFailed = failed !== null && failed === missing;

  useEffect(() => {
    if (!missing || fetchFailed) return;
    let cancelled = false;
    fetchPosts(missing.split(','))
      .then((found) => {
        if (!cancelled) setFetched((prev) => new Map([...prev, ...found]));
      })
      .catch(() => {
        if (!cancelled) setFailed(missing);
      });
    return () => {
      cancelled = true;
    };
  }, [missing, fetchFailed]);

  if (!isOwner) return null;

  if (status === 'error' || fetchFailed) {
    return (
      <div className="flex flex-col items-center gap-3 py-12 px-4 text-center" role="alert" data-testid="saved-error">
        <p className="text-sm text-text-secondary m-0">
          {t(bookmarkMessageKey(status === 'error' ? (error ?? 'failed') : 'failed'))}
        </p>
        <Button variant="secondary" onClick={() => (status === 'error' ? void load(ownerPubkey, true) : setFailed(null))}>
          {t('bookmarks.retry')}
        </Button>
      </div>
    );
  }

  const posts = wanted.map((id) => fetched.get(id)).filter((p): p is NostrImagePost => !!p);
  const gone = wanted.filter((id) => fetched.has(id) && fetched.get(id) === null);
  // Before the first answer only; later pages keep the grid on screen while they load
  if (status !== 'ready' || (posts.length === 0 && gone.length === 0 && missing !== '')) {
    return (
      <p className="py-12 text-center text-sm text-text-muted" data-testid="saved-loading">
        {t('bookmarks.loading')}
      </p>
    );
  }

  const removeGone = async () => {
    try {
      await removeMany(ownerPubkey, gone);
    } catch (err) {
      addToast(t(bookmarkMessageKey(bookmarkErrorCode(err), true)), 'error', 6000);
    }
  };

  return (
    <div data-testid="saved-posts">
      <p className="px-4 pt-3 m-0 text-xs text-text-muted">{t('bookmarks.privacy')}</p>
      {gone.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 px-4 pt-3 text-xs text-text-secondary" data-testid="saved-gone">
          <span>{t('bookmarks.gone', { count: gone.length })}</span>
          <Button variant="ghost" onClick={removeGone} disabled={gone.some((id) => pending.includes(id))}>
            {t('bookmarks.removeGone')}
          </Button>
        </div>
      )}
      <PostGrid posts={posts} currentUserPubkey={viewer ?? undefined} emptyMessage={t('profile.noBookmarks')} filterMuted={false} />
      {ids.length > shown && (
        <div className="flex justify-center py-4">
          <Button variant="secondary" onClick={() => setShown((n) => n + PAGE)}>
            {t('bookmarks.loadMore')}
          </Button>
        </div>
      )}
    </div>
  );
}
