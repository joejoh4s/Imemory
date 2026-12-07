'use client';

/**
 * useInfiniteTimeline — TanStack Query infinite scroll hook for the Nostr feed.
 * 
 * Fetches NIP-68 kind 20 image posts from the read index (/api/feed). Likes and new posts are
 * published to the relays and shown at once by the components.
 */

import { useInfiniteQuery } from '@tanstack/react-query';
import { useCallback, useRef, useEffect } from 'react';
import { fetchTimeline } from '@/lib/query/fetchers';
import { queryKeys } from '@/lib/query/keys';
import type { NostrImagePost, FeedPage } from '@/types/nostr';

export function useInfiniteTimeline() {
  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isLoading,
    isError,
    error,
    refetch,
  } = useInfiniteQuery({
    queryKey: queryKeys.timelineInfinite(),
    queryFn: ({ pageParam }) => fetchTimeline(pageParam as string | undefined),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage: FeedPage) => lastPage.nextCursor ?? undefined,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });

  const posts: NostrImagePost[] =
    data?.pages.flatMap((page) => (page as FeedPage).posts) ?? [];

  // Detect fallback mode (first page had no follows → explore content)
  const isFallback = (data?.pages[0] as (FeedPage & { isFallback?: boolean }) | undefined)?.isFallback ?? false;

  // ── Intersection Observer for infinite scroll ────────────────────────────
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasNextPage && !isFetchingNextPage) {
          void fetchNextPage();
        }
      },
      { rootMargin: '200px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [fetchNextPage, hasNextPage, isFetchingNextPage]);

  const refresh = useCallback(() => { void refetch(); }, [refetch]);

  return {
    posts,
    isLoading,
    isFetchingMore: isFetchingNextPage,
    hasMore: hasNextPage ?? false,
    error: isError ? (error?.message ?? 'Failed to load feed') : null,
    isFallback,
    sentinelRef,
    refresh,
  };
}
