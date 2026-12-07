'use client';

/**
 * The people the composer offers: GET /api/mentions/suggest for the text typed after `@` or
 * in the "Tag people" search, a moment after typing stops. Plain fetch with the session cookie: a
 * signer is never asked just to suggest names, and an expired session suggests nothing.
 */
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { SuggestedPerson } from '@/lib/db/queries/mentions';

export type { SuggestedPerson };

/** Typing pauses this long before the server is asked */
const DEBOUNCE_MS = 200;

function useDebounced<T>(value: T, ms: number): T {
  const [shown, setShown] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setShown(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return shown;
}

export function usePeopleSearch(query: string | null, opts: { postId?: string; enabled: boolean }): { people: SuggestedPerson[]; loading: boolean } {
  const q = useDebounced(query, DEBOUNCE_MS);
  const enabled = opts.enabled && q !== null && q === query;
  const { data, isFetching } = useQuery({
    queryKey: ['mention-suggest', opts.postId ?? '', q],
    enabled,
    staleTime: 60_000,
    retry: false,
    queryFn: async ({ signal }): Promise<SuggestedPerson[]> => {
      const qs = new URLSearchParams({ q: q ?? '' });
      if (opts.postId) qs.set('post', opts.postId);
      const res = await fetch(`/api/mentions/suggest?${qs}`, { credentials: 'same-origin', signal });
      if (!res.ok) return [];
      return ((await res.json()) as { people?: SuggestedPerson[] }).people ?? [];
    },
  });
  return { people: enabled ? (data ?? []) : [], loading: opts.enabled && query !== null && (q !== query || isFetching) };
}
