'use client';

import { Heart, MessageCircle, Images } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { ContentWarningTile } from '@/components/post/ContentWarningCover/ContentWarningCover';
import { useUnmutedPosts } from '@/hooks/useMuteFilter';
import { plainTextOf } from '@/lib/mentions/rules';
import type { NostrImagePost } from '@/types/nostr';

interface PostGridProps {
  posts: NostrImagePost[];
  currentUserPubkey?: string;
  emptyMessage?: string;
  /** Leave out what the viewer muted (default). The owner's Saved tab shows every bookmark */
  filterMuted?: boolean;
}

/**
 * A grid of post thumbnails; each one is a real link, so crawlers find the post pages. The
 * server renders every post; a signed-in viewer's muted ones go once the mute list is loaded.
 */
export function PostGrid({ posts: allPosts, emptyMessage, filterMuted = true }: PostGridProps) {
  const t = useTranslations('mutes');
  const posts = useUnmutedPosts(allPosts, filterMuted);
  if (posts.length === 0) {
    return (
      <div className="grid grid-cols-3 gap-0.5">
        <p className="col-span-3 text-center text-text-muted py-16 text-sm">
          {allPosts.length > 0 ? t('allPostsHidden') : (emptyMessage ?? 'No posts yet')}
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-3 gap-0.5">
      {posts.map((post) => {
        const firstImage = post.images[0];
        // The imeta thumb is about an eighth of the image's bytes; posts without one show the image
        const thumbUrl = firstImage ? (firstImage.thumb ?? firstImage.url) : null;
        const likeCount = post.likesCount ?? 0;
        const hasMultiple = post.images.length > 1;
        // Mentions read as their names (or short npubs), never as nostr:npub1… references
        const caption = post.content ? plainTextOf(post.content, post.mentions) : '';

        return (
          <Link
            key={post.id}
            href={`/post/${encodeURIComponent(post.id)}`}
            className="relative block aspect-square overflow-hidden bg-bg-card cursor-pointer group"
            aria-label={caption ? Array.from(caption).slice(0, 60).join('') : `Post by ${post.npub?.slice(0, 12) ?? 'user'}`}
          >
            {post.contentWarning !== null && post.contentWarning !== undefined ? (
              // A NIP-36 content-warning: no thumbnail; the post page asks first
              <ContentWarningTile />
            ) : thumbUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={thumbUrl}
                alt={firstImage?.alt || Array.from(caption).slice(0, 100).join('')}
                className="object-cover block transition-transform duration-300 group-hover:scale-104 size-full"
                loading="lazy"
                decoding="async"
                onError={(e) => {
                  const img = e.currentTarget as HTMLImageElement;
                  // A thumbnail that cannot load (lost or never made):
                  // the image itself, once; nothing when that fails too
                  if (firstImage?.thumb && img.dataset.fallback !== '1') {
                    img.dataset.fallback = '1';
                    img.src = firstImage.url;
                    return;
                  }
                  img.style.display = 'none';
                }}
              />
            ) : (
              <div className="bg-bg-elevated flex items-center justify-center p-2 size-full">
                <span className="text-xs text-text-muted text-center leading-tight line-clamp-4">
                  {Array.from(caption).slice(0, 80).join('')}{Array.from(caption).length > 80 ? '…' : ''}
                </span>
              </div>
            )}

            {/* Multi-image badge */}
            {hasMultiple && (
              <div
                className="absolute top-1.5 right-1.5 bg-[rgba(0,0,0,0.6)] text-white rounded-full px-1.5 py-0.5 flex items-center gap-1 text-[10px] font-semibold"
                aria-hidden="true"
              >
                <Images size={11} />
                {post.images.length}
              </div>
            )}

            {/* Hover overlay with stats */}
            <div
              className="absolute inset-0 bg-[rgba(0,0,0,0.45)] opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-center justify-center gap-5 text-white"
              aria-hidden="true"
            >
              <div className="flex items-center gap-1.5 text-sm font-semibold">
                <Heart size={18} fill="currentColor" />
                {likeCount}
              </div>
              <div className="flex items-center gap-1.5 text-sm font-semibold">
                <MessageCircle size={18} />
                {post.commentsCount ?? 0}
              </div>
            </div>
          </Link>
        );
      })}
    </div>
  );
}
