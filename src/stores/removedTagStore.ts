/**
 * The tags the signed-in user took off in this browser (POST
 * /api/mentions/removals). Screens show the user's own mention in those events as the short npub
 * at once (src/hooks/useShownMentions.ts), before the read index's copy has the removal and server
 * data says so too. Keyed by viewer and event; cleared on sign-out. `takeTagOff` sends one request
 * per tag: while it runs (`pending`) the menu item is gone and a second one does nothing.
 */
import { create } from 'zustand';
import { shortNpub, type MentionViews } from '@/lib/mentions/rules';
import { removeMyTag } from '@/lib/mentions/controls-client';

interface RemovedTagState {
  /** `${viewer}:${eventId}` */
  removed: ReadonlySet<string>;
  /** being taken off now, same keys */
  pending: ReadonlySet<string>;
  add: (viewer: string, eventId: string) => void;
  setPending: (key: string, on: boolean) => void;
  reset: () => void;
}

const keyOf = (viewer: string, eventId: string) => `${viewer}:${eventId}`;

export const useRemovedTagStore = create<RemovedTagState>()((set) => ({
  removed: new Set(),
  pending: new Set(),
  add: (viewer, eventId) => set((s) => ({ removed: new Set([...s.removed, keyOf(viewer, eventId)]) })),
  setPending: (key, on) =>
    set((s) => {
      const pending = new Set(s.pending);
      if (on) pending.add(key);
      else pending.delete(key);
      return { pending };
    }),
  reset: () => set({ removed: new Set(), pending: new Set() }),
}));

/** Is the viewer's tag on `eventId` taken off here, or being taken off now? */
export function tagGoneOrGoing(s: Pick<RemovedTagState, 'removed' | 'pending'>, viewer: string | null, eventId: string): boolean {
  if (!viewer) return false;
  const key = keyOf(viewer, eventId);
  return s.removed.has(key) || s.pending.has(key);
}

/**
 * Take the viewer's tag off `eventId` (POST /api/mentions/removals), once: resolves to the change's
 * transaction id (null: it was off already on the server), or `undefined` when this browser has
 * taken it off or is taking it off now (nothing sent). Throws the request's ControlError.
 */
export async function takeTagOff(viewer: string, eventId: string): Promise<string | null | undefined> {
  const store = useRemovedTagStore.getState();
  if (tagGoneOrGoing(store, viewer, eventId)) return undefined;
  const key = keyOf(viewer, eventId);
  store.setPending(key, true);
  try {
    const xact = await removeMyTag(eventId);
    useRemovedTagStore.getState().add(viewer, eventId);
    return xact;
  } finally {
    useRemovedTagStore.getState().setPending(key, false);
  }
}

/** `views` with the viewer's own entry as the short npub without a link when the viewer took it off */
export function withoutRemovedTag(views: MentionViews | undefined, viewer: string | null, removed: boolean): MentionViews | undefined {
  if (!views || !viewer || !removed || !views[viewer]) return views;
  return { ...views, [viewer]: { label: shortNpub(viewer), href: null } };
}
