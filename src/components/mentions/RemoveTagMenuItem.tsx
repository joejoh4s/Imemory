'use client';

/**
 * "Remove my tag" in a post's or comment's menu: only for the signed-in person
 * the event tags or mentions, while it shows as a link to them. After a confirmation it takes the
 * tag off for this platform (it cannot be undone; the event and other apps keep
 * it), and the mention shows as the short npub at once (removedTagStore); server-rendered parts
 * (the post page's caption) follow once the read index has the removal.
 */
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { UserMinus } from 'lucide-react';
import { useUIStore } from '@/stores/uiStore';
import { useViewerPubkey } from '@/hooks/useViewerPubkey';
import { takeTagOff, tagGoneOrGoing, useRemovedTagStore } from '@/stores/removedTagStore';
import { ControlError, waitForMentionControlsCopy } from '@/lib/mentions/controls-client';
import type { MentionViews } from '@/lib/mentions/rules';

export function RemoveTagMenuItem({
  eventId,
  views,
  kind,
  size = 'sm',
  onDone,
}: {
  eventId: string;
  /** how the event's mentions show now (already less a tag taken off here) */
  views: MentionViews | undefined;
  kind: 'post' | 'comment';
  size?: 'sm' | 'xs';
  onDone: () => void;
}) {
  const t = useTranslations('mentions');
  const { addToast } = useUIStore();
  const viewer = useViewerPubkey();
  // Gone while the request runs too, so reopening the menu cannot send it twice
  const going = useRemovedTagStore((s) => tagGoneOrGoing(s, viewer, eventId));
  const router = useRouter();
  if (!viewer || going || !views?.[viewer]?.href) return null;

  const remove = async () => {
    onDone();
    if (!window.confirm(t(kind === 'post' ? 'removeConfirmPost' : 'removeConfirmComment'))) return;
    try {
      const xact = await takeTagOff(viewer, eventId);
      if (xact === undefined) return;
      addToast(t('removed'), 'success');
      // Server data (the post page, the Tagged tab, the notifications) reads the copy, a moment later
      void waitForMentionControlsCopy(xact).then(() => router.refresh());
    } catch (err) {
      const code = err instanceof ControlError ? err.code : 'failed';
      addToast(t(code === 'rate_limited' ? 'tooManyChanges' : 'removeFailed'), 'error');
    }
  };

  return (
    <button
      role="menuitem"
      type="button"
      onClick={() => void remove()}
      data-testid="remove-my-tag"
      className={size === 'xs'
        ? 'flex items-center gap-2 w-full px-3 py-2 text-xs text-text-secondary bg-transparent hover:bg-surface transition-colors'
        : 'flex items-center gap-2 w-full px-4 py-2.5 text-sm text-text-secondary bg-transparent hover:bg-surface transition-colors'}
    >
      <UserMinus size={size === 'xs' ? 12 : 14} aria-hidden="true" />
      {t('removeTag')}
    </button>
  );
}
