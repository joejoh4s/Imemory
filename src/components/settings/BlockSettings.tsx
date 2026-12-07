'use client';

/**
 * Settings → Blocked: the accounts the user blocks on this platform, newest first,
 * each with "Unblock" (the same dialog as elsewhere, which offers to unmute too). Blocks are added
 * from a profile or from a post's or comment's menu. The platform keeps them (never a Nostr event,
 * so other apps do not see them); the private mute list is what other apps can use (Settings →
 * Muted).
 */
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Ban } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { Avatar } from '@/components/ui/Avatar/Avatar';
import { Button } from '@/components/ui/Button/Button';
import { useViewerPubkey } from '@/hooks/useViewerPubkey';
import { useBlockStore } from '@/stores/blockStore';
import { BlockDialog } from '@/components/block/BlockDialog';
import { shortKey, useProfiles } from './MuteSettings';

export function BlockSettings() {
  const t = useTranslations('blocks');
  const viewer = useViewerPubkey();
  const { pubkey, status, blocked, pending, load } = useBlockStore();
  const [unblocking, setUnblocking] = useState<{ pubkey: string; name: string } | null>(null);

  // Read again on every visit: a block made on another device shows up
  useEffect(() => {
    if (viewer) void load(viewer, true);
  }, [viewer, load]);

  const mine = pubkey === viewer ? blocked : [];
  const profiles = useProfiles(mine);

  if (!viewer) return null;
  return (
    <section aria-labelledby="blocked-heading" className="space-y-4" data-testid="block-settings">
      <h2 id="blocked-heading" className="text-lg font-semibold text-text-primary">{t('title')}</h2>
      <p className="text-sm text-text-secondary text-pretty">{t('intro')}</p>
      {status === 'error' ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-rose-500">{t('errors.load')}</p>
          <Button variant="secondary" onClick={() => void load(viewer, true)}>{t('retry')}</Button>
        </div>
      ) : status !== 'ready' || pubkey !== viewer ? (
        <p className="text-sm text-text-muted" role="status">{t('loading')}</p>
      ) : mine.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-8 text-center text-text-muted">
          <Ban size={28} strokeWidth={1.5} className="opacity-40" aria-hidden="true" />
          <p className="text-sm text-pretty">{t('empty')}</p>
        </div>
      ) : (
        <ul className="divide-y divide-border" data-testid="blocked-accounts">
          {mine.map((key) => {
            const p = profiles.get(key);
            const name = p?.displayName || p?.name || shortKey(p?.npub ?? key);
            return (
              <li key={key} className="flex items-center justify-between gap-3 py-3" data-testid="blocked-account">
                <Link href={`/profile/${p?.npub ?? key}`} className="flex min-w-0 items-center gap-2 text-text-primary no-underline hover:text-primary">
                  <Avatar src={p?.avatarUrl ?? undefined} alt={name} size="xs" />
                  <span className="truncate text-sm">{name}</span>
                </Link>
                <button
                  type="button"
                  className="shrink-0 rounded-full border border-border px-3 py-1.5 text-xs text-text-secondary hover:text-text-primary disabled:opacity-50"
                  disabled={pending.includes(key)}
                  onClick={() => setUnblocking({ pubkey: key, name })}
                  aria-label={t('unblockItem', { name })}
                >
                  {t('unblock')}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {unblocking && (
        <BlockDialog open onClose={() => setUnblocking(null)} target={unblocking.pubkey} name={unblocking.name} mode="unblock" />
      )}
    </section>
  );
}
