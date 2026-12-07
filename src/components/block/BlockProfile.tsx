'use client';

/**
 * A profile's and a post page's block parts:
 * - `BlockProfileButton`: "Block" / "Unblock" next to Mute on someone else's profile.
 * - `BlockGate`: in place of a profile's content, or of a post and its comments, when the viewer
 *   and the account do not see each other. The server sends nothing of it then
 *   (`relation`, from the read index); the viewer's own block list hides it at once after a block on
 *   this page, before the server knows. After an unblock here the page reloads once the read index
 *   has it (BlockDialog), and shows the content again.
 */
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Ban, EyeOff, ShieldOff } from 'lucide-react';
import { useViewerPubkey } from '@/hooks/useViewerPubkey';
import { useBlockedAccounts } from '@/hooks/useMuteFilter';
import { useBlockStore } from '@/stores/blockStore';
import { Button } from '@/components/ui/Button/Button';
import { BlockDialog } from './BlockDialog';
import type { BlockRelation } from '@/lib/blocks/read-filter';

/** Does the viewer block `pubkey`: the loaded list, else what the server said */
function useBlocking(pubkey: string, serverBlocking: boolean): { viewer: string | null; blocking: boolean } {
  const { viewer, blocked } = useBlockedAccounts();
  return { viewer, blocking: blocked ? blocked.has(pubkey) : serverBlocking };
}

export function BlockProfileButton({ pubkey, name, serverBlocking }: { pubkey: string; name: string; serverBlocking: boolean }) {
  const t = useTranslations('blocks');
  const { viewer, blocking } = useBlocking(pubkey, serverBlocking);
  const busy = useBlockStore((s) => s.pending.includes(pubkey));
  const [open, setOpen] = useState(false);
  if (!viewer || viewer === pubkey) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={busy}
        data-testid="block-profile"
        aria-pressed={blocking}
        className="inline-flex items-center gap-1 rounded-full border border-border bg-transparent px-3 py-2 text-xs text-text-muted hover:text-text-primary disabled:opacity-50"
      >
        {blocking ? <ShieldOff size={13} aria-hidden="true" /> : <Ban size={13} aria-hidden="true" />}
        {blocking ? t('unblock') : t('block')}
      </button>
      <BlockDialog open={open} onClose={() => setOpen(false)} target={pubkey} name={name} mode={blocking ? 'unblock' : 'block'} />
    </>
  );
}

/** After an unblock the server's page is reloaded this often, this many times */
const RELOAD_EVERY_MS = 2_000;
const RELOAD_TRIES = 5;

interface BlockGateProps {
  pubkey: string;
  name: string;
  /** how the server saw it (null: nothing in the way, the children are the content) */
  relation: BlockRelation;
  kind: 'profile' | 'post';
  children: ReactNode;
}

export function BlockGate({ pubkey, name, relation, kind, children }: BlockGateProps) {
  const t = useTranslations('blocks');
  const viewer = useViewerPubkey();
  const { blocked } = useBlockedAccounts();
  const { blocking } = useBlocking(pubkey, relation === 'blocking');
  const [open, setOpen] = useState(false);
  // The server still saw a block the viewer's own list no longer has (unblocked here, in another
  // tab, or on another device; the read index's copy is behind): reload a few times, then offer it
  const unblockedSince = relation === 'blocking' && blocked !== null && !blocking;
  const router = useRouter();
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!unblockedSince || tries >= RELOAD_TRIES) return;
    const id = setTimeout(() => {
      setTries((n) => n + 1);
      router.refresh();
    }, RELOAD_EVERY_MS);
    return () => clearTimeout(id);
  }, [unblockedSince, tries, router]);

  if (relation === 'blocked_by' && viewer !== pubkey) {
    return (
      <div className="flex flex-col items-center gap-3 py-12 px-4 text-center" role="note" data-testid={`${kind}-unavailable`}>
        <EyeOff size={28} className="text-text-muted opacity-60" aria-hidden="true" />
        <p className="text-sm text-text-secondary m-0 max-w-sm text-pretty">{kind === 'profile' ? t('profileUnavailable') : t('postUnavailable')}</p>
      </div>
    );
  }
  // Before hydration the viewer is null and `blocking` is the server's word, so the HTML matches
  if (viewer !== pubkey && blocking) {
    return (
      <div className="flex flex-col items-center gap-3 py-12 px-4 text-center" role="note" data-testid={`${kind}-blocked`}>
        <Ban size={28} className="text-text-muted opacity-60" aria-hidden="true" />
        <p className="text-sm text-text-secondary m-0 max-w-sm text-pretty">{kind === 'profile' ? t('profileBlocked', { name }) : t('postBlocked', { name })}</p>
        <p className="text-xs text-text-muted m-0 max-w-sm text-pretty">{t('onlyHere')}</p>
        <Button variant="secondary" onClick={() => setOpen(true)}>
          {t('unblock')}
        </Button>
        <BlockDialog open={open} onClose={() => setOpen(false)} target={pubkey} name={name} mode="unblock" />
      </div>
    );
  }
  if (relation === 'blocking') {
    // Unblocked; the server has not sent the content yet
    return (
      <div className="flex flex-col items-center gap-3 py-12 px-4 text-center" role="status" data-testid={`${kind}-unblocked`}>
        <p className="text-sm text-text-muted m-0">{tries < RELOAD_TRIES ? t('unblockedLoading') : t('unblockedStale')}</p>
        {tries >= RELOAD_TRIES && (
          <Button variant="secondary" onClick={() => window.location.reload()}>
            {t('reload')}
          </Button>
        )}
      </div>
    );
  }
  return <>{children}</>;
}
