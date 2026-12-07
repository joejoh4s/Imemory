'use client';

import { useState, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale } from 'next-intl';
import { Avatar } from '@/components/ui/Avatar/Avatar';
import { Link } from '@/i18n/navigation';
import { useUIStore } from '@/stores/uiStore';
import { PostActions } from '@/components/post/PostActions/PostActions';
import { PostAuthorMenu } from '@/components/post/PostAuthorMenu/PostAuthorMenu';
import { ContentWarningCover } from '@/components/post/ContentWarningCover/ContentWarningCover';
import { Caption } from '@/components/post/Caption/Caption';
import { useMentionViews } from '@/hooks/useMentionViews';
import { useShownMentions } from '@/hooks/useShownMentions';
import type { NostrImagePost } from '@/types/nostr';

interface PostCardProps {
  post: NostrImagePost;
  currentUserPubkey?: string;
}

function formatRelativeTime(date: Date): string {
  const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

function shortNpub(npub?: string | null): string {
  if (!npub) return 'anon';
  if (npub.length <= 16) return npub;
  return `${npub.slice(0, 12)}…${npub.slice(-4)}`;
}

// Grid column pattern based on image count
const GRID_COLS: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-2',
  4: 'grid-cols-2',
};

/** A post in the feed. The post page renders its own server-side view (PostDetail) */
export function PostCard({ post }: PostCardProps) {
  const router = useRouter();
  const locale = useLocale();
  const { openImageViewer } = useUIStore();
  const [deleted, setDeleted] = useState(false);
  // The server's views, or asked for (relay posts and the post just published)
  const mentions = useShownMentions(post.id, useMentionViews(post));

  const goToDetail = useCallback(() => {
    router.push(`/${locale}/post/${encodeURIComponent(post.id)}`);
  }, [router, locale, post.id]);

  const imageUrls = post.images.map((img) => img.url).filter(Boolean);
  const imageAlts = post.images.map((img) => img.alt ?? '');
  const visibleImages = imageUrls.slice(0, 4);
  const extraCount = imageUrls.length - 4;

  // Normalize createdAt — API JSON responses serialize Date as string
  const createdAt = useMemo(
    () => (post.createdAt instanceof Date ? post.createdAt : new Date(post.createdAt)),
    [post.createdAt],
  );

  const authorNpub = post.author?.npub ?? post.npub ?? null;
  const authorName = post.author?.displayName ?? post.author?.name ?? shortNpub(authorNpub);
  const authorAvatar = post.author?.avatarUrl ?? undefined;

  // Don't render soft-deleted posts
  if (deleted) return null;

  return (
    <article className="bg-bg-card border border-border rounded-xl px-5 py-4 transition-colors duration-200 hover:border-border-hover [content-visibility:auto] [contain-intrinsic-size:0_320px]">

      {/* Author header */}
      <header className="flex items-start gap-3 mb-3">
        <Link
          href={`/profile/${authorNpub ?? post.pubkey}`}
          className="shrink-0 rounded-full transition-opacity duration-150 hover:opacity-85"
          aria-label={`View ${authorName}'s profile`}
        >
          <Avatar src={authorAvatar} alt={authorName} size="sm" />
        </Link>
        <div className="flex-1 min-w-0">
          <Link
            href={`/profile/${authorNpub ?? post.pubkey}`}
            className="text-sm font-semibold text-text-primary truncate block no-underline transition-colors duration-150 hover:text-primary"
          >
            {authorName}
          </Link>
          <span className="text-xs text-text-muted truncate block">{shortNpub(authorNpub)}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {post.isRelayPost && (
            <span
              className="flex items-center gap-1 text-[10px] text-emerald-500 bg-[rgba(16,185,129,0.08)] border border-[rgba(16,185,129,0.2)] px-1.5 py-0.5 rounded-full font-medium"
              title="Live from Nostr relay"
            >
              <span className="rounded-full bg-emerald-500 animate-pulse size-1.5" aria-hidden="true" />
              relay
            </span>
          )}
          <Link href={`/post/${post.id}`} className="text-xs text-text-muted whitespace-nowrap no-underline transition-colors duration-150 hover:text-text-secondary">
            <time dateTime={createdAt.toISOString()} title={createdAt.toLocaleString()}>
              {formatRelativeTime(createdAt)}
            </time>
          </Link>
          {/* More menu — only the author sees it */}
          <PostAuthorMenu post={post} mentions={mentions} onDeleted={() => setDeleted(true)} />
        </div>
      </header>

      {/* Post caption */}
      {post.content && (
        <p
          className="text-base text-text-primary leading-relaxed mb-3 whitespace-pre-wrap wrap-break-word text-pretty cursor-pointer hover:text-text-secondary transition-colors duration-150"
          // A hashtag link inside goes to its own page
          onClick={(e) => { if (!(e.target as Element).closest('a')) goToDetail(); }}
          title="View post"
        >
          <Caption text={post.content} tags={post.hashtags} mentions={mentions} />
        </p>
      )}

      {/* Images — NIP-68 imeta, max 4 visible + overlay; covered by a NIP-36 content-warning */}
      {visibleImages.length > 0 && (
        <ContentWarningCover reason={post.contentWarning} className="mb-3">
          <div
            className={`grid gap-0.5 rounded-lg overflow-hidden mb-3 ${GRID_COLS[Math.min(visibleImages.length, 4)]}`}
          >
            {visibleImages.map((url, i) => (
              <div
                key={url}
                className={`relative aspect-square overflow-hidden bg-bg-card cursor-pointer group ${visibleImages.length === 3 && i === 0 ? 'col-span-2' : ''}`}
                onClick={() => openImageViewer(imageUrls, i)}
                role="button"
                tabIndex={0}
                aria-label={imageAlts[i] ? imageAlts[i] : `View image ${i + 1}`}
                onKeyDown={(e) => e.key === 'Enter' && openImageViewer(imageUrls, i)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={url}
                  alt={imageAlts[i] ?? ''}
                  className="object-cover block transition-transform duration-300 group-hover:scale-103 size-full"
                  loading="lazy"
                  decoding="async"
                  onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
                />
                {/* Hover overlay */}
                <div className="absolute inset-0 bg-[rgba(0,0,0,0.15)] opacity-0 group-hover:opacity-100 transition-opacity duration-150" aria-hidden="true" />
                {/* More images overlay */}
                {i === 3 && extraCount > 0 && (
                  <div
                    className="absolute inset-0 bg-[rgba(0,0,0,0.55)] flex items-center justify-center text-white text-xl font-bold"
                    aria-label={`View all ${imageUrls.length} images`}
                    onClick={(e) => { e.stopPropagation(); openImageViewer(imageUrls, 4); }}
                  >
                    +{extraCount}
                  </div>
                )}
              </div>
            ))}
          </div>
        </ContentWarningCover>
      )}

      <PostActions post={post} onComment={goToDetail} />
    </article>
  );
}
