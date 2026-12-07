'use client';

/**
 * Walkthrough step 4: the Blossom server list (kind 10063), which tells other Nostr
 * apps where the user's images are. Sign-in no longer publishes a default one:
 * this step does, only after the user has seen that none was found and confirmed, and
 * it looks once more right before signing, so a list that turns up late is kept instead of replaced.
 * Adding mirrors is Settings → Media servers.
 */
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/Button/Button';
import { Link } from '@/i18n/navigation';
import { useSignerErrorToast } from '@/hooks/useSignerErrorToast';
import { BLOSSOM_SERVER_LIST_KIND, platformBlossom, serverListTemplate, serversOf } from '@/lib/blossom/servers';
import { signAndPublish } from '@/lib/nostr/publish';
import { RelayQueryError } from '@/lib/nostr/relay-query';
import { latestOwnEvent } from '@/lib/nostr/user-relays';
import { queryKeys } from '@/lib/query/keys';
import { MissingNotice } from './MissingNotice';

export interface MediaStepProps {
  pubkey: string;
  confirmedNew: boolean;
  retrying: boolean;
  onRetry: () => void;
  onConfirmNew: () => void;
  /** the list now in use: the one published here, or one found on the last look */
  onSaved: (servers: string[], eventId: string | null) => void;
}

export function MediaStep({ pubkey, confirmedNew, retrying, onRetry, onConfirmNew, onSaved }: MediaStepProps) {
  const t = useTranslations('welcome');
  const queryClient = useQueryClient();
  const signerToast = useSignerErrorToast();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const found = await latestOwnEvent(pubkey, BLOSSOM_SERVER_LIST_KIND);
      if (found) {
        onSaved(serversOf(found), null);
        return;
      }
      const { event, platform } = await signAndPublish(serverListTemplate([]));
      if (!platform.ok) throw new Error(t('relayRefused'));
      // The composer and Settings read the list through this query
      queryClient.setQueryData(queryKeys.blossomServers(pubkey), serversOf(event));
      onSaved(serversOf(event), event.id);
    } catch (err) {
      if (err instanceof RelayQueryError) setError(t('relayUnavailable'));
      else if (!signerToast(err)) setError(err instanceof Error ? err.message : t('failed'));
    } finally {
      setSaving(false);
    }
  };

  if (!confirmedNew) return <MissingNotice what={t('missing.media')} retrying={retrying} onRetry={onRetry} onConfirm={onConfirmNew} />;
  return (
    <div className="flex flex-col gap-3 text-sm text-text-secondary" data-testid="step-media-form">
      <p className="m-0">{t('media.default')}</p>
      <ul className="m-0 flex flex-col gap-1 pl-5 font-mono text-xs">
        <li>{platformBlossom()}</li>
      </ul>
      {error && <p role="alert" className="m-0 text-rose-500">{error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={save} loading={saving} data-testid="welcome-save-media">{t('media.useDefault')}</Button>
        <Link href="/settings/media" className="text-primary underline">{t('media.pickOwn')}</Link>
      </div>
    </div>
  );
}
