'use client';

/**
 * Settings → Relays: the user's relay list (NIP-65 kind 10002). The Imemory relay is always
 * first and always used: every event must be stored there. Every other relay is the user's choice,
 * a public one or their own; write relays get a copy of every event, and other clients look for the
 * user's events there. Saving signs a new kind 10002 and sends it to the old and the new write
 * relays, so clients that read either find it.
 *
 * A list that was not found may only be on relays that answered too slowly:
 * the page says so and offers a retry, and shows the defaults for saving only after the
 * user confirms they have none. Right before signing it reads the list again; when that differs from
 * what the page showed (found late, or changed in another app), it shows the newest and signs nothing.
 */
import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus, Radio, X } from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { useSignerErrorToast } from '@/hooks/useSignerErrorToast';
import { publishEvent, signEvent } from '@/lib/nostr/publish';
import { RelayQueryError } from '@/lib/nostr/relay-query';
import { fetchRelayList, rememberRelayList } from '@/lib/nostr/user-relays';
import {
  defaultRelayList,
  MAX_LIST_RELAYS,
  normalizeRelayUrl,
  platformRelayUrl,
  publishTargets,
  RECOMMENDED_RELAYS,
  relayListFromTags,
  relayListTemplate,
  type RelayPolicy,
} from '@/lib/nostr/relay-list';
import { queryKeys } from '@/lib/query/keys';
import { MissingNotice } from '@/components/onboarding/MissingNotice';

type SaveState = { status: 'idle' | 'saved' | 'failed' | 'changed' | 'checkFailed' };

const sameList = (a: RelayPolicy[] | null, b: RelayPolicy[] | null) => JSON.stringify(a) === JSON.stringify(b);

const TOGGLE = 'shrink-0 text-xs font-medium rounded-md px-2 py-1 border cursor-pointer disabled:cursor-not-allowed disabled:opacity-60';

export function RelaySettings() {
  const t = useTranslations('settings.relays');
  const tMissing = useTranslations('welcome.missing');
  const { pubkey } = useAuthStore();
  const queryClient = useQueryClient();
  const signerToast = useSignerErrorToast();
  // The platform relay must answer: a list shown (and saved) from no answer would replace the real one
  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: queryKeys.relayList(pubkey ?? ''),
    queryFn: async () => {
      const list = await fetchRelayList(pubkey!);
      rememberRelayList(pubkey!, list);
      return list;
    },
    enabled: Boolean(pubkey),
    staleTime: 5 * 60_000,
    retry: 1,
  });
  /** null until the user changes something: the list from the relays is shown */
  const [edited, setEdited] = useState<RelayPolicy[] | null>(null);
  const [input, setInput] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  /** the user saw that no list was found and said they have none */
  const [confirmedNew, setConfirmedNew] = useState(false);
  const missing = data === null && !confirmedNew;
  const platform = platformRelayUrl();
  const others = (edited ?? data ?? defaultRelayList()).filter((r) => r.url !== platform);
  const maxOthers = MAX_LIST_RELAYS - 1;

  const add = (raw: string) => {
    const url = normalizeRelayUrl(raw);
    if (!url) return setInputError(t('invalid'));
    if (url === platform || others.some((r) => r.url === url)) return setInputError(t('duplicate'));
    if (others.length >= maxOthers) return setInputError(t('tooMany', { max: maxOthers }));
    setEdited([...others, { url, read: true, write: true }]);
    setInput('');
    setInputError(null);
  };

  const toggle = (url: string, key: 'read' | 'write') =>
    setEdited(others.map((r) => (r.url === url ? { ...r, [key]: !r[key] } : r)));

  const [saveState, save, saving] = useActionState<SaveState>(async () => {
    if (!pubkey) return { status: 'failed' };
    try {
      // The newest list, read again: one found late or changed elsewhere is shown, never replaced
      const latest = await fetchRelayList(pubkey);
      if (data === undefined || !sameList(latest, data)) {
        rememberRelayList(pubkey, latest);
        queryClient.setQueryData(queryKeys.relayList(pubkey), latest);
        setEdited(null);
        return { status: 'changed' };
      }
      const event = await signEvent(relayListTemplate(others));
      // The old write relays learn about the new list too (NIP-65)
      const targets = [...new Set([...publishTargets(relayListFromTags(event.tags)), ...publishTargets(data ?? null)])];
      const { platform: answer } = await publishEvent(event, targets);
      if (!answer.ok) {
        console.warn('[RelaySettings] the platform relay refused the list:', answer.reason);
        return { status: 'failed' };
      }
      const saved = relayListFromTags(event.tags);
      rememberRelayList(pubkey, saved);
      queryClient.setQueryData(queryKeys.relayList(pubkey), saved);
      setEdited(null);
      return { status: 'saved' };
    } catch (err) {
      if (err instanceof RelayQueryError) return { status: 'checkFailed' };
      if (!signerToast(err)) console.warn('[RelaySettings] publish failed:', err);
      return { status: 'failed' };
    }
  }, { status: 'idle' });

  const suggestions = RECOMMENDED_RELAYS.filter((s) => s !== platform && !others.some((r) => r.url === s));

  return (
    <section className="flex flex-col gap-4" aria-labelledby="relay-settings-heading">
      <h2 id="relay-settings-heading" className="sr-only">{t('title')}</h2>
      <p className="text-sm text-text-secondary text-pretty">{t('intro')}</p>

      {isLoading && (
        <p className="flex items-center gap-2 text-sm text-text-muted"><Loader2 size={14} className="animate-spin" aria-hidden="true" />{t('loading')}</p>
      )}
      {isError && <p className="text-sm text-error text-pretty" role="alert">{t('unavailable')}</p>}
      {missing && <MissingNotice what={tMissing('relays')} retrying={isFetching} onRetry={() => void refetch()} onConfirm={() => setConfirmedNew(true)} />}
      {saveState.status === 'changed' && edited === null && <p className="text-sm text-text-secondary text-pretty" role="status" data-testid="relay-list-changed">{t('changed')}</p>}
      {!missing && (
        <>
          {data === null && edited === null && <p className="text-sm text-text-muted text-pretty">{t('defaults')}</p>}

          <ul className="flex flex-col divide-y divide-border border border-border rounded-lg" data-testid="relay-list">
            {platform && (
              <li className="flex items-center gap-3 px-4 py-3">
                <Radio size={14} className="text-text-muted shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate font-mono text-sm text-text-primary">{platform}</span>
                <span className="shrink-0 text-xs text-text-muted">{t('platform')}</span>
              </li>
            )}
            {others.map((r) => (
              <li key={r.url} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3" data-testid="relay-list-entry">
                <Radio size={14} className="text-text-muted shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate font-mono text-sm text-text-primary">{r.url}</span>
                {(['read', 'write'] as const).map((key) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={r[key]}
                    // A relay is listed for reading, writing or both; remove it to drop both
                    disabled={r[key] && !r[key === 'read' ? 'write' : 'read']}
                    onClick={() => toggle(r.url, key)}
                    aria-label={t(key === 'read' ? 'readFor' : 'writeFor', { relay: r.url })}
                    className={`${TOGGLE} ${r[key] ? 'bg-[rgba(108,99,255,0.12)] text-primary border-primary' : 'bg-transparent text-text-muted border-border hover:bg-bg-card'}`}
                  >
                    {t(key)}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setEdited(others.filter((o) => o.url !== r.url))}
                  aria-label={t('remove', { relay: r.url })}
                  className="shrink-0 flex items-center justify-center size-7 rounded-md text-text-muted bg-transparent border-none cursor-pointer hover:bg-bg-card hover:text-text-primary"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </li>
            ))}
            {others.length === 0 && <li className="px-4 py-3 text-sm text-text-muted">{t('none')}</li>}
          </ul>

          <form
            className="flex flex-col gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              add(input);
            }}
          >
            <label htmlFor="relay-input" className="text-sm font-medium text-text-secondary">{t('addLabel')}</label>
            <div className="flex gap-2">
              <input
                id="relay-input"
                type="text"
                inputMode="url"
                value={input}
                onChange={(e) => { setInput(e.target.value); setInputError(null); }}
                placeholder="wss://relay.example.com"
                aria-invalid={inputError ? true : undefined}
                aria-describedby={inputError ? 'relay-input-error' : undefined}
                className="min-w-0 flex-1 bg-bg-input border border-border rounded-md text-text-primary px-3 py-2 text-sm font-mono outline-none placeholder:text-text-muted focus:border-border-focus"
              />
              <button type="submit" className="shrink-0 flex items-center gap-1.5 text-sm font-medium text-text-primary bg-transparent border border-border rounded-md px-3 py-2 cursor-pointer hover:bg-bg-card">
                <Plus size={14} aria-hidden="true" />{t('add')}
              </button>
            </div>
            {inputError && <p id="relay-input-error" className="text-xs text-error" role="alert">{inputError}</p>}
            <p className="text-xs text-text-muted">{t('addHint')}</p>
          </form>

          {suggestions.length > 0 && (
            <div className="flex flex-col gap-2">
              <p className="text-sm font-medium text-text-secondary">{t('recommended')}</p>
              <div className="flex flex-wrap gap-2">
                {suggestions.map((s) => (
                  <button key={s} type="button" onClick={() => add(s)} className="text-xs font-mono text-text-primary bg-transparent border border-border rounded-md px-2.5 py-1.5 cursor-pointer hover:bg-bg-card">
                    + {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          <form action={save} className="flex items-center gap-3">
            <button
              type="submit"
              disabled={saving || data === undefined || (edited === null && data !== null)}
              className="flex items-center gap-2 text-sm font-medium text-white bg-primary border-none rounded-md px-4 py-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {saving && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}{t('save')}
            </button>
            {saveState.status === 'saved' && edited === null && <span className="text-sm text-text-secondary" role="status">{t('saved')}</span>}
            {saveState.status === 'failed' && <span className="text-sm text-error" role="alert">{t('saveFailed')}</span>}
            {saveState.status === 'checkFailed' && <span className="text-sm text-error text-pretty" role="alert">{t('checkFailed')}</span>}
          </form>
        </>
      )}
      <p className="text-xs text-text-muted text-pretty">{t('note')}</p>
    </section>
  );
}
