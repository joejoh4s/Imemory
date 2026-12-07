'use client';

/**
 * Walkthrough step 3: the relay list (kind 10002). Sign-in no longer publishes a
 * default one: this step does, only after the user has seen that
 * none was found and confirmed, and it looks once more right before signing, so a list that turns
 * up late is kept instead of replaced. Picking relays one by one is Settings → Relays.
 */
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/Button/Button';
import { Link } from '@/i18n/navigation';
import { useSignerErrorToast } from '@/hooks/useSignerErrorToast';
import { signAndPublish } from '@/lib/nostr/publish';
import { defaultRelayList, platformRelayUrl, relayListTemplate, type RelayPolicy } from '@/lib/nostr/relay-list';
import { RelayQueryError } from '@/lib/nostr/relay-query';
import { fetchRelayList, rememberRelayList } from '@/lib/nostr/user-relays';
import { MissingNotice } from './MissingNotice';

export interface RelayStepProps {
  pubkey: string;
  confirmedNew: boolean;
  retrying: boolean;
  onRetry: () => void;
  onConfirmNew: () => void;
  /** the list now in use: the one published here, or one found on the last look */
  onSaved: (list: RelayPolicy[], eventId: string | null) => void;
}

export function RelayStep({ pubkey, confirmedNew, retrying, onRetry, onConfirmNew, onSaved }: RelayStepProps) {
  const t = useTranslations('welcome');
  const signerToast = useSignerErrorToast();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const platform = platformRelayUrl();
  const list = defaultRelayList();

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const found = await fetchRelayList(pubkey);
      if (found) {
        rememberRelayList(pubkey, found);
        onSaved(found, null);
        return;
      }
      const { event, platform: answer } = await signAndPublish(relayListTemplate(list));
      if (!answer.ok) throw new Error(t('relayRefused'));
      rememberRelayList(pubkey, list);
      onSaved(list, event.id);
    } catch (err) {
      if (err instanceof RelayQueryError) setError(t('relayUnavailable'));
      else if (!signerToast(err)) setError(err instanceof Error ? err.message : t('failed'));
    } finally {
      setSaving(false);
    }
  };

  if (!confirmedNew) return <MissingNotice what={t('missing.relays')} retrying={retrying} onRetry={onRetry} onConfirm={onConfirmNew} />;
  return (
    <div className="flex flex-col gap-3 text-sm text-text-secondary" data-testid="step-relays-form">
      <p className="m-0">{t('relays.default')}</p>
      <ul className="m-0 flex flex-col gap-1 pl-5 font-mono text-xs">
        {[...(platform ? [platform] : []), ...list.map((r) => r.url).filter((u) => u !== platform)].map((url) => (
          <li key={url}>{url}</li>
        ))}
      </ul>
      {error && <p role="alert" className="m-0 text-rose-500">{error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={save} loading={saving} data-testid="welcome-save-relays">{t('relays.useDefault')}</Button>
        <Link href="/settings/relays" className="text-primary underline">{t('relays.pickOwn')}</Link>
      </div>
    </div>
  );
}
