'use client';

/**
 * The action bar of a post: like, comment, repost, bookmark and share. Shared by
 * the feed card and the server-rendered post page, which keeps everything else static.
 */

import { useState, useCallback, useRef, useEffect } from 'react';
import { useTranslations, useLocale } from 'next-intl';
import { Heart, MessageCircle, Share2, Repeat2, Bookmark } from 'lucide-react';
import { useUIStore } from '@/stores/uiStore';
import { useAuthStore } from '@/stores/authStore';
import { POST_KIND, publishLike, publishRepost, REACTION_KIND, REPOST_KIND, undoReaction } from '@/lib/nostr/interactions';
import { useSignerErrorToast } from '@/hooks/useSignerErrorToast';
import { bookmarkErrorCode, bookmarkMessageKey, useBookmarkStore, type BookmarkErrorCode } from '@/stores/bookmarkStore';
import { SignerError } from '@/lib/nostr/signer/core';
import type { NostrImagePost } from '@/types/nostr';

interface PostActionsProps {
  post: NostrImagePost;
  /** The comment button; without it the button goes to this page's comment box (#comment-input) */
  onComment?: () => void;
}

const ACTION_BTN =
  'inline-flex items-center gap-1.5 px-3 py-2 min-w-[44px] justify-center rounded-full bg-transparent border-none text-text-muted text-sm font-medium cursor-pointer transition-all duration-150 select-none active:scale-[0.92] hover:bg-[rgba(108,99,255,0.08)] hover:text-text-secondary disabled:opacity-50 disabled:cursor-not-allowed';

// Client-side 2s cooldown — prevent rapid toggling
const CLIENT_COOLDOWN_MS = 2000;

function shortNpub(npub?: string | null): string {
  if (!npub) return 'anon';
  if (npub.length <= 16) return npub;
  return `${npub.slice(0, 12)}…${npub.slice(-4)}`;
}

function focusCommentBox() {
  const input = document.getElementById('comment-input');
  if (input) {
    input.scrollIntoView({ behavior: 'smooth', block: 'center' });
    input.focus({ preventScroll: true });
  } else {
    document.getElementById('comments')?.scrollIntoView({ behavior: 'smooth' });
  }
}

export function PostActions({ post, onComment }: PostActionsProps) {
  const t = useTranslations();
  const locale = useLocale();
  const { addToast } = useUIStore();
  const { pubkey } = useAuthStore();
  const signerToast = useSignerErrorToast();

  const [liked, setLiked] = useState(post.isLiked ?? false);
  const [likeCount, setLikeCount] = useState(post.likesCount ?? 0);
  const [liking, setLiking] = useState(false);
  const [reposting, setReposting] = useState(false);
  const [reposted, setReposted] = useState(post.isReposted ?? false);
  const [repostCount, setRepostCount] = useState(post.repostsCount ?? 0);
  const commentCount = post.commentsCount ?? 0;
  // Bookmarks are the user's NIP-51 list (kind 10003, private items), loaded once per session
  const bookmarksReady = useBookmarkStore((s) => s.pubkey === pubkey && s.status === 'ready');
  const bookmarked = useBookmarkStore((s) => s.pubkey === pubkey && s.view.includes(post.id));
  const bookmarking = useBookmarkStore((s) => s.pending.includes(post.id));
  const loadBookmarks = useBookmarkStore((s) => s.load);
  const toggleBookmark = useBookmarkStore((s) => s.toggle);
  // Set at the click itself, so a second click before the store updates does nothing
  const bookmarkBusy = useRef(false);
  useEffect(() => {
    const s = useBookmarkStore.getState();
    // Not again after an error: the next click loads it
    if (pubkey && (s.pubkey !== pubkey || s.status === 'idle')) void loadBookmarks(pubkey);
  }, [pubkey, loadBookmarks]);

  const likeLastAt = useRef(0);
  const repostLastAt = useRef(0);

  const authorName = post.author?.displayName ?? post.author?.name ?? shortNpub(post.author?.npub ?? post.npub);

  // The like and repost events this page published, so undoing them needs no lookup
  const likeIds = useRef<string[]>([]);
  const repostIds = useRef<string[]>([]);

  // Likes are kind 7 events the user signs, sent to the relays; unliking is a kind:5 of them
  const handleLike = useCallback(async () => {
    if (liking) return;
    if (!pubkey) { addToast('Log in to like posts', 'error'); return; }
    // Client cooldown: prevent rapid toggling
    const now = Date.now();
    if (now - likeLastAt.current < CLIENT_COOLDOWN_MS) {
      addToast('Please wait before toggling like again', 'error');
      return;
    }
    likeLastAt.current = now;
    setLiking(true);
    const wasLiked = liked;
    setLiked(!wasLiked);
    setLikeCount((c) => Math.max(0, c + (wasLiked ? -1 : 1)));

    try {
      if (wasLiked) {
        const { platform } = await undoReaction(post.id, pubkey, REACTION_KIND, likeIds.current);
        if (!platform.ok) throw new Error(`The platform relay refused the unlike: ${platform.reason ?? ''}`);
        likeIds.current = [];
      } else {
        const { event, platform } = await publishLike(post);
        if (!platform.ok) throw new Error(`The platform relay refused the like: ${platform.reason ?? ''}`);
        likeIds.current = [event.id];
      }
      addToast(wasLiked ? t('post.unlike') : t('post.liked'), 'success');
    } catch (err) {
      setLiked(wasLiked);
      setLikeCount((c) => Math.max(0, c + (wasLiked ? 1 : -1)));
      console.warn('[Like]', err);
      if (!signerToast(err)) addToast('Failed to like post', 'error');
    } finally {
      setLiking(false);
    }
  }, [liked, liking, post, pubkey, addToast, signerToast, t]);

  const handleShare = useCallback(() => {
    const url = `${window.location.origin}/${locale}/post/${post.id}`;
    if (navigator.share) {
      navigator.share({ url, title: `${authorName} on Imemory` }).catch(() => {});
    } else {
      navigator.clipboard.writeText(url).then(() => addToast(t('common.copied'), 'success'));
    }
  }, [locale, post.id, authorName, addToast, t]);

  const handleRepost = useCallback(async () => {
    if (!pubkey) { addToast(t('auth.login') + ' — Log in to repost', 'error'); return; }
    if (reposting) return;
    // Client cooldown: prevent rapid toggling
    const now = Date.now();
    if (now - repostLastAt.current < CLIENT_COOLDOWN_MS) {
      addToast('Please wait before toggling repost again', 'error');
      return;
    }
    repostLastAt.current = now;
    setReposting(true);
    try {
      if (reposted) {
        // The user's kind:5 deletes the repost events
        const { platform } = await undoReaction(post.id, pubkey, REPOST_KIND, repostIds.current);
        if (!platform.ok) throw new Error(`The platform relay refused the unrepost: ${platform.reason ?? ''}`);
        repostIds.current = [];
        setReposted(false);
        setRepostCount((c) => Math.max(0, c - 1));
        addToast(t('post.unreposted'), 'success');
      } else {
        // NIP-18 kind 16, content empty
        const { event, platform } = await publishRepost({ id: post.id, pubkey: post.pubkey, kind: POST_KIND });
        if (!platform.ok) throw new Error(`The platform relay refused the repost: ${platform.reason ?? ''}`);
        repostIds.current = [event.id];
        setReposted(true);
        setRepostCount((c) => c + 1);
        addToast(t('post.reposted'), 'success');
      }
    } catch (err) {
      console.warn('[Repost]', err);
      if (!signerToast(err)) addToast(t('post.repostFailed'), 'error');
    } finally {
      setReposting(false);
    }
  }, [pubkey, reposting, reposted, post.id, post.pubkey, addToast, signerToast, t]);

  const handleBookmark = useCallback(async () => {
    if (!pubkey) { addToast(t('bookmarks.signIn'), 'error'); return; }
    if (bookmarking || bookmarkBusy.current) return;
    bookmarkBusy.current = true;
    const show = (code: BookmarkErrorCode, saving: boolean) => {
      const key = bookmarkMessageKey(code, saving);
      // Signer errors the bookmarks have no words of their own for: the signer's toast
      if (key.startsWith('signer.')) return void signerToast(new SignerError(code as SignerError['code']));
      addToast(t(key), 'error', 6000);
    };
    try {
      // Without a loaded list the click loads it first, so a bookmark is never removed by mistake
      if (!bookmarksReady) {
        await loadBookmarks(pubkey, true);
        const s = useBookmarkStore.getState();
        if (s.status !== 'ready') return show(s.error ?? 'failed', false);
      }
      const now = await toggleBookmark(pubkey, post.id);
      addToast(now ? t('bookmarks.added') : t('bookmarks.removed'), 'success');
    } catch (err) {
      show(bookmarkErrorCode(err), true);
    } finally {
      bookmarkBusy.current = false;
    }
  }, [pubkey, bookmarking, bookmarksReady, post.id, addToast, loadBookmarks, toggleBookmark, signerToast, t]);

  return (
    <footer className="flex items-center gap-0.5 mt-3 pt-3 border-t border-border">
      {/* Like */}
      <button
        className={`${ACTION_BTN} ${liked ? 'text-rose-500! hover:bg-[rgba(244,63,94,0.08)]!' : ''}`}
        onClick={handleLike}
        aria-label={liked ? t('post.unlike') : t('post.like')}
        aria-pressed={liked}
        type="button"
        disabled={liking}
      >
        <Heart size={16} fill={liked ? 'currentColor' : 'none'} aria-hidden="true" />
        {likeCount > 0 && <span>{likeCount}</span>}
      </button>

      {/* Comment */}
      <button className={ACTION_BTN} aria-label={t('post.comment')} type="button" onClick={onComment ?? focusCommentBox}>
        <MessageCircle size={16} aria-hidden="true" />
        {commentCount > 0 && <span>{commentCount}</span>}
      </button>

      {/* Repost — direct toggle (Instagram style, no quote) */}
      <button
        className={`${ACTION_BTN} ${reposted ? 'text-emerald-500! hover:bg-[rgba(16,185,129,0.08)]!' : ''}`}
        onClick={handleRepost}
        aria-label={reposted ? t('post.undoRepost') : t('post.repost')}
        aria-pressed={reposted}
        type="button"
        title={reposted ? t('post.undoRepost') : t('post.repost')}
        disabled={reposting}
      >
        <Repeat2 size={16} aria-hidden="true" />
        {repostCount > 0 && <span>{repostCount}</span>}
      </button>

      {/* Bookmark */}
      <button
        className={`${ACTION_BTN} ${bookmarked ? 'text-amber-400! hover:bg-[rgba(251,191,36,0.08)]!' : ''}`}
        onClick={handleBookmark}
        aria-label={bookmarked ? t('post.removeBookmark') : t('post.bookmark')}
        aria-pressed={bookmarked}
        type="button"
        disabled={bookmarking}
      >
        <Bookmark size={16} fill={bookmarked ? 'currentColor' : 'none'} aria-hidden="true" />
      </button>

      {/* Share */}
      <button className={ACTION_BTN} onClick={handleShare} aria-label={t('post.share')} type="button">
        <Share2 size={16} aria-hidden="true" />
      </button>

    </footer>
  );
}
