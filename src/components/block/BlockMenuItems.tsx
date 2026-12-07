'use client';

/**
 * "Block" in a post's or a comment's "More options" menu, for a signed-in viewer on someone else's content; "Unblock" when the viewer blocks
 * the account already. The menu closes when an item is chosen, so the dialog lives with the menu's
 * owner (`useBlockMenu`).
 */
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Ban, ShieldOff } from 'lucide-react';
import { useBlockStore } from '@/stores/blockStore';
import { BlockDialog } from './BlockDialog';

const ITEM = 'flex items-center gap-2 w-full text-text-secondary bg-transparent hover:bg-surface transition-colors disabled:opacity-50';

export type BlockChoice = 'block' | 'unblock';

/** Does the viewer block `target` (as far as the loaded list says)? */
export function useIsBlocked(viewer: string | null, target: string): boolean {
  return useBlockStore((s) => s.pubkey === viewer && s.blocked.includes(target));
}

interface BlockMenuItemsProps {
  viewer: string | null;
  author: string;
  onChoose: (choice: BlockChoice) => void;
  size?: 'sm' | 'xs';
}

export function BlockMenuItems({ viewer, author, onChoose, size = 'sm' }: BlockMenuItemsProps) {
  const t = useTranslations('blocks');
  const blocked = useIsBlocked(viewer, author);
  const busy = useBlockStore((s) => s.pending.includes(author));
  if (!viewer || viewer === author) return null;

  const cls = `${ITEM} ${size === 'sm' ? 'px-4 py-2.5 text-sm' : 'px-3 py-2 text-xs'}`;
  const icon = size === 'sm' ? 14 : 12;
  if (blocked) {
    return (
      <button role="menuitem" type="button" className={cls} disabled={busy} data-testid="unblock-account" onClick={() => onChoose('unblock')}>
        <ShieldOff size={icon} aria-hidden="true" />
        {t('unblock')}
      </button>
    );
  }
  return (
    <button role="menuitem" type="button" className={cls} disabled={busy} data-testid="block-account" onClick={() => onChoose('block')}>
      <Ban size={icon} aria-hidden="true" />
      {t('block')}
    </button>
  );
}

/** The menu's owner keeps the dialog: `choose` opens it, `dialog` renders it */
export function useBlockMenu(opts: { target: string; name: string }) {
  const [open, setOpen] = useState(false);
  // The last choice stays after the dialog closes
  const [choice, setChoice] = useState<BlockChoice>('block');
  // Mounted on first use only: a thread has one menu per comment
  const [used, setUsed] = useState(false);
  const dialog = used && (
    <BlockDialog
      open={open}
      onClose={() => setOpen(false)}
      target={opts.target}
      name={opts.name}
      mode={choice === 'unblock' ? 'unblock' : 'block'}
    />
  );
  const choose = (next: BlockChoice) => {
    setChoice(next);
    setUsed(true);
    setOpen(true);
  };
  return { choose, dialog };
}
