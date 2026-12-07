'use client';

/**
 * ProfileCommentThread — Twitter/X-style comment thread display
 * Shows: [Original Post Card] ──── [User's comment]
 * Used in the Profile > Comments tab.
 *
 * Handles:
 * - Active posts: shows content + full-aspect-ratio image
 * - Deleted posts (deletedAt != null): "Deleted by the author", linking to the thread (the
 *   comments stay there; the API sends no text or images of the deleted post)
 * - Missing posts (post === null): "Post no longer available"
 * - What the viewer muted: a comment or an original post muted by account, word, hashtag
 *   or thread is left out once the mute list is loaded
 */

import { useState, useEffect, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2, MessageCircle, Trash2 } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar/Avatar';
import { Link } from '@/i18n/navigation';
import { useMuteFilter } from '@/hooks/useMuteFilter';
import { MentionText } from '@/components/post/Caption/Caption';
import type { MentionViews } from '@/lib/mentions/rules';

interface PostSummary {
  id: string;
  pubkey: string;
  content: string | null;
  imageUrls: string[];
  createdAt: string;
  deletedAt: string | null;
  author: {
    pubkey: string;
    npub: string | null;
    name: string | null;
    displayName: string | null;
    avatarUrl: string | null;
  };
  _count: { likes: number; comments: number; reposts: number };
  /** How the caption's mentions show */
  mentions?: MentionViews;
}

interface CommentWithPost {
  id: string;
  postId: string;
  content: string;
  createdAt: string;
  /** How the comment's mentions show */
  mentions?: MentionViews;
  post: PostSummary | null;
}

interface ProfileCommentThreadProps {
  pubkey: string;
  viewerPubkey?: string;
  displayName: string;
  avatarUrl?: string;
}

function timeAgo(date: string | Date): string {
  const diff = Math.floor((Date.now() - new Date(date as string).getTime()) / 1000);
  if (diff < 60) return `${diff}s`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

function shortNpub(npub: string | null): string {
  if (!npub) return 'anon';
  return `${npub.slice(0, 10)}...${npub.slice(-4)}`;
}

export function ProfileCommentThread({
  pubkey,
  displayName,
  avatarUrl,
}: ProfileCommentThreadProps) {
  const t = useTranslations('profileThread');
  const [comments, setComments] = useState<CommentWithPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const muteFilter = useMuteFilter();

  useEffect(() => {
    setLoading(true);
    fetch(`/api/users/${encodeURIComponent(pubkey)}/comments`)
      .then((r) => r.json())
      .then((data: { comments: CommentWithPost[] }) => {
        setComments(data.comments ?? []);
      })
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, [pubkey]);

  const shown = useMemo(() => comments.filter((c) =>
    muteFilter({ pubkey, content: c.content, threadIds: [c.id, c.postId], mentions: c.mentions }) === null &&
    (c.post === null || c.post.deletedAt != null || muteFilter({ pubkey: c.post.pubkey, content: c.post.content, threadIds: [c.post.id], mentions: c.post.mentions }) === null),
  ), [comments, pubkey, muteFilter]);

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-3 py-16 text-text-muted">
        <Loader2 size={20} className="animate-spin" />
        <span className="text-sm">{t('loading')}</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center gap-2 py-16 text-text-muted">
        <p className="text-sm">{t('failed')}</p>
      </div>
    );
  }


  if (shown.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 py-16 text-text-muted">
        <MessageCircle size={36} strokeWidth={1.2} className="opacity-30" />
        <p className="text-sm">{t('empty')}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col divide-y divide-border">
      {shown.map((c) => {
        const post = c.post;
        const postHref = `/post/${encodeURIComponent(c.postId)}`;
        const isDeleted = post != null && post.deletedAt != null;
        const isMissing = post === null;

        const postAuthorName = post
          ? (post.author.displayName ?? post.author.name ?? shortNpub(post.author.npub))
          : t('unknownAuthor');
        const postAuthorHref = post
          ? `/profile/${post.author.npub ?? post.author.pubkey}`
          : '#';

        return (
          <article key={c.id} className="hover:bg-(--color-bg-card-hover,rgba(255,255,255,0.03)) transition-colors p-4">

            {/* ── Original post section ── */}
            <div className="flex gap-3">
              {/* Avatar + connecting line */}
              <div className="flex flex-col items-center shrink-0">
                {isMissing || isDeleted ? (
                  <div className="rounded-full bg-surface flex items-center justify-center border border-border size-8">
                    <Trash2 size={13} className="text-text-muted opacity-60" />
                  </div>
                ) : (
                  <Link href={postAuthorHref} className="rounded-full">
                    <Avatar
                      src={post!.author.avatarUrl ?? undefined}
                      alt={postAuthorName}
                      size="sm"
                    />
                  </Link>
                )}
                <div className="w-[2px] flex-1 min-h-8 bg-border my-1.5 rounded-full" aria-hidden="true" />
              </div>

              {/* Post content */}
              <div className="flex-1 min-w-0 pb-2">
                {isMissing ? (
                  <div className="rounded-md border border-dashed border-border text-sm text-text-muted bg-surface/20 p-3">
                    {t('postMissing')}
                  </div>
                ) : isDeleted ? (
                  <Link href={postHref} className="no-underline block">
                    <div className="rounded-md border border-dashed border-rose-800/40 bg-rose-950/20 hover:bg-rose-950/30 transition-colors p-3">
                      <div className="flex items-center gap-2 text-sm text-rose-400/80 mb-0.5">
                        <Trash2 size={13} />
                        <span className="font-medium">{t('postDeleted')}</span>
                      </div>
                      <p className="text-xs text-text-muted">{t('viewThread')}</p>
                    </div>
                  </Link>
                ) : (
                  <>
                    {/* Author + time */}
                    <div className="flex items-center gap-2 mb-1">
                      <Link
                        href={postAuthorHref}
                        className="text-sm font-semibold text-text-primary no-underline hover:text-primary transition-colors truncate"
                      >
                        {postAuthorName}
                      </Link>
                      <span className="text-xs text-text-muted shrink-0">{timeAgo(post!.createdAt)}</span>
                    </div>
                    {/* Post caption */}
                    {post!.content && (
                      <p className="text-sm text-text-secondary leading-relaxed line-clamp-3 mb-2">
                        <MentionText text={post!.content} mentions={post!.mentions} />
                      </p>
                    )}
                    {/* Post image — cropped preview (Instagram-style, object-cover) */}
                    {post!.imageUrls.length > 0 && (
                      <Link href={postHref} className="block mb-2 group">
                        {post!.imageUrls.length === 1 ? (
                          <div className="relative overflow-hidden rounded-md border border-border bg-surface" style={{ height: '180px' }}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={post!.imageUrls[0]}
                              alt={t('imageAlt', { n: 1 })}
                              className="object-cover group-hover:scale-102 transition-transform duration-200 size-full"
                              loading="lazy"
                              onError={(e) => { (e.currentTarget as HTMLImageElement).parentElement!.style.display = 'none'; }}
                            />
                          </div>
                        ) : (
                          <div className="grid grid-cols-2 gap-0.5 rounded-md overflow-hidden border border-border" style={{ height: '150px' }}>
                            {post!.imageUrls.slice(0, 4).map((url, i) => (
                              <div key={i} className="relative overflow-hidden bg-surface">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={url}
                                  alt={t('imageAlt', { n: i + 1 })}
                                  className="object-cover size-full"
                                  loading="lazy"
                                  onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }}
                                />
                                {i === 3 && post!.imageUrls.length > 4 && (
                                  <div className="absolute inset-0 bg-black/60 flex items-center justify-center text-white text-sm font-semibold">
                                    +{post!.imageUrls.length - 4}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </Link>
                    )}
                    {/* Stats */}
                    <div className="flex items-center gap-4 mt-1 text-xs text-text-muted">
                      <span>❤ {post!._count.likes}</span>
                      <span>💬 {post!._count.comments}</span>
                      <span>🔁 {post!._count.reposts}</span>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* ── User's comment ── */}
            <div className="flex gap-3 mt-2">
              <div className="shrink-0">
                <Avatar src={avatarUrl} alt={displayName} size="sm" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center flex-wrap gap-2 mb-0.5">
                  <span className="text-sm font-semibold text-text-primary">{displayName}</span>
                  <span className="text-xs text-text-muted">{timeAgo(c.createdAt)}</span>
                  <Link
                    href={postHref}
                    className="text-xs text-primary no-underline hover:underline ml-auto transition-colors shrink-0"
                    title={t('viewPostTitle')}
                  >
                    {t('viewPost')}
                  </Link>
                </div>
                <p className="text-sm text-text-primary leading-relaxed whitespace-pre-wrap wrap-break-word">
                  <MentionText text={c.content} mentions={c.mentions} />
                </p>
              </div>
            </div>

          </article>
        );
      })}
    </div>
  );
}