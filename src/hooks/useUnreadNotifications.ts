'use client';

import { useQuery } from '@tanstack/react-query';
import { useViewerPubkey } from './useViewerPubkey';

/** Every query of the notifications (the bell, the page): invalidate it when something was marked read */
export const NOTIFICATIONS_QUERY_KEY = ['notifications'] as const;
/** How often the bell asks (polled, no WebSocket); not while the tab is hidden */
export const UNREAD_POLL_MS = 60_000;

export interface UnreadCounts {
  social: number;
}

/** The signed-in user's unread notifications; null when signed out */
export function useUnreadNotifications(): UnreadCounts | null {
  const pubkey = useViewerPubkey();
  const query = useQuery({
    queryKey: [...NOTIFICATIONS_QUERY_KEY, 'unread', pubkey],
    enabled: pubkey !== null,
    queryFn: async (): Promise<UnreadCounts> => {
      const res = await fetch('/api/notifications/unread', { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      return (await res.json()) as UnreadCounts;
    },
    refetchInterval: UNREAD_POLL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    staleTime: 10_000,
    retry: false,
  });
  return pubkey && query.data ? query.data : null;
}

/** The badge text: nothing at 0, "99+" past 99 */
export function unreadBadge(n: number): string | null {
  if (n <= 0) return null;
  return n > 99 ? '99+' : String(n);
}
