'use client';

/**
 * A profile page's mute parts: the "Mute" / "Unmute" button, and the
 * gate over the profile's posts and comments when the viewer muted the account. The server renders
 * the content for everyone; the gate covers it once the viewer's mute list is loaded, with
 * "Show posts" for this visit (the account stays muted elsewhere).
 */
import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Volume2, VolumeX } from 'lucide-react';
import { useViewerPubkey } from '@/hooks/useViewerPubkey';
import { useMuteRules } from '@/hooks/useMuteFilter';
import { useMuteStore } from '@/stores/muteStore';
import { Button } from '@/components/ui/Button/Button';
import { useIsMuted, useMuteAction, useMuteBusy } from './useMuteAction';

export function MuteProfileButton({ pubkey }: { pubkey: string }) {
  const t = useTranslations('mutes');
  const viewer = useViewerPubkey();
  const { setMuted } = useMuteAction(viewer);
  const muted = useIsMuted(viewer, 'p', pubkey);
  const busy = useMuteBusy('p', pubkey);
  if (!viewer || viewer === pubkey) return null;
  return (
    <button
      type="button"
      onClick={() => void setMuted('p', pubkey, !muted)}
      disabled={busy}
      data-testid="mute-profile"
      aria-pressed={muted}
      className="inline-flex items-center gap-1 rounded-full border border-border bg-transparent px-3 py-2 text-xs text-text-muted hover:text-text-primary disabled:opacity-50"
    >
      {muted ? <Volume2 size={13} aria-hidden="true" /> : <VolumeX size={13} aria-hidden="true" />}
      {muted ? t('unmute') : t('mute')}
    </button>
  );
}

export function MutedProfileGate({ pubkey, children }: { pubkey: string; children: ReactNode }) {
  const t = useTranslations('mutes');
  // Loads the list too: the gate is on every profile page
  const { viewer, rules, revealed } = useMuteRules();
  const reveal = useMuteStore((s) => s.reveal);
  const covered = viewer !== null && viewer !== pubkey && rules !== null && rules.pubkeys.has(pubkey) && !revealed.includes(pubkey);
  if (!covered) return <>{children}</>;
  return (
    <div className="flex flex-col items-center gap-3 py-12 px-4 text-center" role="note" data-testid="profile-muted">
      <VolumeX size={28} className="text-text-muted opacity-60" aria-hidden="true" />
      <p className="text-sm text-text-secondary m-0 max-w-sm text-pretty">{t('profileMuted')}</p>
      <Button variant="secondary" onClick={() => reveal(pubkey)}>
        {t('showPosts')}
      </Button>
    </div>
  );
}
