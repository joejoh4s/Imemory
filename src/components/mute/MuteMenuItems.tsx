'use client';

/**
 * "Mute account" / "Mute this thread" in a post's or a comment's "More options" menu, for a signed-in viewer on someone else's content. Each one says "Unmute" when it is muted.
 */
import { useTranslations } from 'next-intl';
import { MessageSquareOff, Volume2, VolumeX } from 'lucide-react';
import { useIsMuted, useMuteAction, useMuteBusy } from './useMuteAction';

const ITEM = 'flex items-center gap-2 w-full text-text-secondary bg-transparent hover:bg-surface transition-colors disabled:opacity-50';

interface MuteMenuItemsProps {
  viewer: string | null;
  /** The content's author */
  author: string;
  /** The thread to offer (a post's id); none for a comment */
  threadId?: string;
  /** Close the menu */
  onDone: () => void;
  size?: 'sm' | 'xs';
}

export function MuteMenuItems({ viewer, author, threadId, onDone, size = 'sm' }: MuteMenuItemsProps) {
  const t = useTranslations('mutes');
  const { setMuted } = useMuteAction(viewer);
  const accountMuted = useIsMuted(viewer, 'p', author);
  const threadMuted = useIsMuted(viewer, 'e', threadId ?? '');
  const accountBusy = useMuteBusy('p', author);
  const threadBusy = useMuteBusy('e', threadId ?? '');
  if (!viewer || viewer === author) return null;

  const cls = `${ITEM} ${size === 'sm' ? 'px-4 py-2.5 text-sm' : 'px-3 py-2 text-xs'}`;
  const icon = size === 'sm' ? 14 : 12;
  return (
    <>
      <button
        role="menuitem"
        type="button"
        className={cls}
        disabled={accountBusy}
        data-testid="mute-account"
        onClick={() => {
          onDone();
          void setMuted('p', author, !accountMuted);
        }}
      >
        {accountMuted ? <Volume2 size={icon} aria-hidden="true" /> : <VolumeX size={icon} aria-hidden="true" />}
        {accountMuted ? t('unmuteAccount') : t('muteAccount')}
      </button>
      {threadId && (
        <button
          role="menuitem"
          type="button"
          className={cls}
          disabled={threadBusy}
          data-testid="mute-thread"
          onClick={() => {
            onDone();
            void setMuted('e', threadId, !threadMuted);
          }}
        >
          <MessageSquareOff size={icon} aria-hidden="true" />
          {threadMuted ? t('unmuteThread') : t('muteThread')}
        </button>
      )}
    </>
  );
}
