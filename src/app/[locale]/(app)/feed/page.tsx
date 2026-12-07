'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useInfiniteTimeline } from '@/hooks/useInfiniteTimeline';
import { useNostrRelayFeed } from '@/hooks/useNostrRelayFeed';
import { PostCard } from '@/components/post/PostCard/PostCard';
import { Spinner } from '@/components/ui/Spinner/Spinner';
import { Button } from '@/components/ui/Button/Button';
import { useAuthStore } from '@/stores/authStore';
import { useUnmutedPosts } from '@/hooks/useMuteFilter';
import { Compass, Users, Radio } from 'lucide-react';

export default function FeedPage() {
  const t = useTranslations();
  const { pubkey } = useAuthStore();

  const { posts: dbPosts, isLoading, isFetchingMore, hasMore, error, isFallback, sentinelRef, refresh } = useInfiniteTimeline();

  const existingIds = useMemo(() => new Set(dbPosts.map((p) => p.id)), [dbPosts]);
  const { liveEvents, connecting: relayConnecting } = useNostrRelayFeed({ enabled: true, existingIds, limit: 30 });
  // Final dedup: relay events that arrive before DB indexing may share the same ID
  const mergedPosts = useMemo(() => {
    const seen = new Set<string>();
    return [...liveEvents, ...dbPosts].filter((p) => {
      if (seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    });
  }, [liveEvents, dbPosts]);
  // Without what the viewer muted, once their mute list is loaded
  const allPosts = useUnmutedPosts(mergedPosts);


  return (
    <div className="max-w-(--content-max-width) mx-auto px-4 py-6">

      <header className="flex items-center gap-3 mb-6">
        <h1 className="font-display text-2xl font-bold text-text-primary text-balance">{t('feed.title')}</h1>
        {relayConnecting && (
          <span className="flex items-center gap-[5px] text-text-muted text-xs" title="Connecting to Nostr relays…">
            <Radio size={12} aria-hidden="true" />
            <span className="rounded-full bg-primary animate-pulse size-1.5" />
          </span>
        )}
      </header>

      {/* Fallback notice */}
      {isFallback && !isLoading && allPosts.length > 0 && (
        <div className="flex items-center gap-2 px-4 py-2 mb-4 bg-[rgba(108,99,255,0.08)] border border-[rgba(108,99,255,0.2)] rounded-lg text-sm text-text-secondary animate-[fadeIn_0.3s_ease]">
          <Compass size={14} aria-hidden="true" />
          <span>You&apos;re seeing popular posts — <strong className="text-primary">follow people</strong> to personalize your feed</span>
        </div>
      )}

      {/* Live relay badge */}
      {liveEvents.length > 0 && (
        <div className="flex items-center gap-2 px-4 py-2 mb-3 bg-[rgba(16,185,129,0.08)] border border-[rgba(16,185,129,0.2)] rounded-lg text-xs text-emerald-500 font-medium">
          <span className="rounded-full bg-emerald-500 animate-pulse shrink-0 size-1.5" aria-hidden="true" />
          {liveEvents.length} new post{liveEvents.length !== 1 ? 's' : ''} from relay
        </div>
      )}

      <div className="flex flex-col gap-4" role="feed" aria-busy={isLoading} aria-label="Photo feed">

        {isLoading && (
          <div className="flex flex-col gap-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="skeleton h-70 rounded-xl" />
            ))}
          </div>
        )}

        {error && !isLoading && (
          <div className="flex flex-col items-center gap-4 py-12 px-4 text-center text-text-secondary">
            <p>{error}</p>
            <Button variant="secondary" onClick={refresh} size="sm">{t('common.retry')}</Button>
          </div>
        )}

        {!isLoading && !error && allPosts.length === 0 && mergedPosts.length > 0 && (
          <p className="py-10 px-4 text-center text-sm text-text-muted" data-testid="feed-all-muted">{t('mutes.allPostsHidden')}</p>
        )}

        {!isLoading && !error && mergedPosts.length === 0 && (
          <div className="py-16 px-4 text-center text-text-muted">
            <Users size={40} className="opacity-40 mb-3 mx-auto" strokeWidth={1.5} />
            <p>{t('feed.empty')}</p>
            <p className="text-sm text-text-muted mt-2">Follow people on the Explore page to see their posts here.</p>
          </div>
        )}

        {allPosts.map((post) => (
          <PostCard key={post.id} post={post} currentUserPubkey={pubkey ?? undefined} />
        ))}

        <div ref={sentinelRef} aria-hidden="true" style={{ height: 1 }} />

        {isFetchingMore && (
          <div className="flex justify-center py-6">
            <Spinner size="md" label={t('feed.loading')} />
          </div>
        )}

        {!hasMore && dbPosts.length > 0 && (
          <p className="text-center text-sm text-text-muted py-6">{t('feed.noMore')}</p>
        )}
      </div>
    </div>
  );
}
