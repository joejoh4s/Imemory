'use client';

/**
 * How a post's mentions show when the server did not say: posts the browser has before the
 * read index does (Explore's relay posts, a post just published). Asks GET /api/mentions/views for
 * the event by id (the server reads the event itself) once per post; until it answers (or when it
 * fails) the mentions show as short npubs without links, never as a wrong link. A post from the
 * server already carries its views.
 */
import { useQuery } from '@tanstack/react-query';
import { referencesIn, type MentionViews } from '@/lib/mentions/rules';

export function useMentionViews(post: { id: string; content: string; mentions?: MentionViews; tagged?: readonly string[] }): MentionViews | undefined {
  const needed = !post.mentions && /^[0-9a-f]{64}$/.test(post.id) && ((post.tagged?.length ?? 0) > 0 || referencesIn(post.content).length > 0);
  const { data } = useQuery({
    queryKey: ['mention-views', post.id],
    enabled: needed,
    staleTime: 5 * 60_000,
    retry: 1,
    queryFn: async (): Promise<MentionViews> => {
      const res = await fetch(`/api/mentions/views?event=${post.id}`, { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`mention views: HTTP ${res.status}`);
      return ((await res.json()) as { views?: MentionViews }).views ?? {};
    },
  });
  return post.mentions ?? data;
}
