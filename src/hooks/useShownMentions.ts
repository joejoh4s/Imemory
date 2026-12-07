'use client';

import { useMemo } from 'react';
import { useViewerPubkey } from '@/hooks/useViewerPubkey';
import { useRemovedTagStore, withoutRemovedTag } from '@/stores/removedTagStore';
import type { MentionViews } from '@/lib/mentions/rules';

/** How event `eventId`'s mentions show now: the server's views, less a tag the viewer took off in this browser */
export function useShownMentions(eventId: string, views: MentionViews | undefined): MentionViews | undefined {
  const viewer = useViewerPubkey();
  const removed = useRemovedTagStore((s) => (viewer ? s.removed.has(`${viewer}:${eventId}`) : false));
  return useMemo(() => withoutRemovedTag(views, viewer, removed), [views, viewer, removed]);
}
