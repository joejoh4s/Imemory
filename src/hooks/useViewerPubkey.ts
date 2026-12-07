'use client';

import { useSyncExternalStore } from 'react';
import { useAuthStore } from '@/stores/authStore';

const subscribeNoop = () => () => {};

/**
 * The signed-in pubkey for rendering parts of a server-rendered page that depend on the viewer.
 * The auth store is restored from localStorage only in the browser, so this is null on the server
 * and during hydration (the HTML matches) and the real value right after.
 */
export function useViewerPubkey(): string | null {
  const pubkey = useAuthStore((s) => s.pubkey);
  const hydrated = useSyncExternalStore(subscribeNoop, () => true, () => false);
  return hydrated ? pubkey : null;
}
