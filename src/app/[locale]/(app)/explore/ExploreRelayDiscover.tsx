'use client';

/**
 * ExploreRelayDiscover — Phase 1C/1D
 * Client component that adds live Nostr relay events to the Explore page.
 * SSR loads DB posts; this component appends fresh relay events not yet indexed.
 */

import { useMemo } from 'react';
import { useNostrRelayFeed } from '@/hooks/useNostrRelayFeed';
import { PostGrid } from '@/components/post/PostGrid/PostGrid';
import { Radio } from 'lucide-react';

interface ExploreRelayDiscoverProps {
  /** IDs already shown from SSR (DB posts) — for deduplication */
  existingIds: string[];
}

export function ExploreRelayDiscover({ existingIds }: ExploreRelayDiscoverProps) {
  // Key on the ids' content so a new array with the same ids keeps the same Set.
  const idsKey = existingIds.join(',');
  const idSet = useMemo(() => new Set(idsKey ? idsKey.split(',') : []), [idsKey]);

  const { liveEvents, connecting } = useNostrRelayFeed({
    enabled: true,
    existingIds: idSet,
    limit: 27, // 9 rows × 3 cols
  });

  if (liveEvents.length === 0 && !connecting) return null;

  return (
    <div className="mt-6 pt-6 border-t border-border">
      <div className="flex items-center gap-2 mb-3 text-xs text-text-muted font-medium">
        <Radio size={14} aria-hidden="true" />
        <span>
          {connecting
            ? 'Connecting to Nostr relays…'
            : `${liveEvents.length} new post${liveEvents.length !== 1 ? 's' : ''} from relay`}
        </span>
        {connecting && <span className="rounded-full bg-primary animate-pulse shrink-0 size-1.5" />}
      </div>

      {liveEvents.length > 0 && (
        <PostGrid posts={liveEvents} emptyMessage="" />
      )}
    </div>
  );
}
