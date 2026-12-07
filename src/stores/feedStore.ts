/**
 * Feed Store (Zustand) — Nostr version
 */

import { create } from 'zustand';
import type { NostrImagePost } from '@/types/nostr';

interface FeedStore {
  posts: NostrImagePost[];
  nextCursor: string | null;
  isLoading: boolean;
  isFetchingMore: boolean;
  hasMore: boolean;
  error: string | null;

  setPosts: (posts: NostrImagePost[], nextCursor: string | null) => void;
  appendPosts: (posts: NostrImagePost[], nextCursor: string | null) => void;
  setLoading: (loading: boolean) => void;
  setFetchingMore: (loading: boolean) => void;
  setError: (error: string | null) => void;
  reset: () => void;

  optimisticLike: (postId: string, liked: boolean, likeDelta: number) => void;
  removePost: (postId: string) => void;
  prependPost: (post: NostrImagePost) => void;
}

const initialState = {
  posts: [] as NostrImagePost[],
  nextCursor: null,
  isLoading: false,
  isFetchingMore: false,
  hasMore: true,
  error: null,
};

export const useFeedStore = create<FeedStore>()((set) => ({
  ...initialState,

  setPosts: (posts, nextCursor) =>
    set({ posts, nextCursor, hasMore: nextCursor !== null, error: null }),

  appendPosts: (posts, nextCursor) =>
    set((s) => ({
      posts: [...s.posts, ...posts],
      nextCursor,
      hasMore: nextCursor !== null,
      isFetchingMore: false,
    })),

  setLoading: (isLoading) => set({ isLoading }),
  setFetchingMore: (isFetchingMore) => set({ isFetchingMore }),
  setError: (error) => set({ error }),
  reset: () => set(initialState),

  optimisticLike: (postId, _liked, likeDelta) =>
    set((s) => ({
      posts: s.posts.map((p) =>
        p.id === postId
          ? { ...p, likesCount: Math.max(0, (p.likesCount ?? 0) + likeDelta) }
          : p,
      ),
    })),

  removePost: (postId) =>
    set((s) => ({ posts: s.posts.filter((p) => p.id !== postId) })),

  prependPost: (post) => set((s) => ({ posts: [post, ...s.posts] })),
}));
