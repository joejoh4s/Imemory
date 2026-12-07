'use client';

/**
 * ReactQueryProvider — wraps the app with TanStack Query v5 client.
 *
 * Strategy: SSR-friendly approach for Next.js App Router.
 * - QueryClient is created once per browser session (singleton via useRef).
 * - Server Components can use `prefetchQuery` + `HydrationBoundary` for
 *   initial data, while client components use hooks normally.
 * - ReactQueryDevtools is only loaded in development.
 *
 * SEO Note: TanStack Query DOES NOT affect SSR HTML output.
 * Google indexes the server-rendered HTML; TQ only enhances client UX
 * (caching, refetch, optimistic updates).
 */

import { useState } from 'react';
import {
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import type { ReactNode } from 'react';

// Default query options — tuned for a social feed app
const defaultQueryOptions = {
  queries: {
    staleTime: 30_000,        // 30s — data is "fresh" for 30s
    gcTime: 5 * 60 * 1000,   // 5 min — keep unused data in cache
    retry: 1,                 // retry failed requests once
    refetchOnWindowFocus: false, // don't refetch on tab switch
  },
};

interface ReactQueryProviderProps {
  children: ReactNode;
}

export function ReactQueryProvider({ children }: ReactQueryProviderProps) {
  // useState ensures each browser session gets its own QueryClient
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: defaultQueryOptions }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      {children}
      {process.env.NODE_ENV === 'development' && (
        <ReactQueryDevtools initialIsOpen={false} buttonPosition="bottom-right" />
      )}
    </QueryClientProvider>
  );
}
