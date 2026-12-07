'use client';

/**
 * Settings → Media servers: the user's Blossom server list (kind 10063). The platform Blossom
 * is always first, because posts are uploaded there; every other server is a mirror that gets a
 * copy of each new post image (src/lib/blossom/mirror.ts), so the images stay available without
 * the platform. A server of the user's own works as well as a public one. Saving signs and
 * publishes a new kind 10063.
 *
 * A list that was not found may only be on relays that answered too slowly:
 * the page says so and offers a retry, and lets the user build a new list only after
 * they confirm they have none. Right before signing it reads the list again; when that differs from
 * what the page showed (found late, or changed in another app), it shows the newest and signs nothing.
 */
import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2, Plus, Server, X } from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { fetchBlossomServers, useBlossomServers } from '@/hooks/useBlossomServers';
import { useSignerErrorToast } from '@/hooks/useSignerErrorToast';
import { MAX_MIRRORS, mirrorsOf, normalizeServer, platformBlossom, RECOMMENDED_MIRRORS, serverListTemplate, serversOf } from '@/lib/blossom/servers';
import { signAndPublish } from '@/lib/nostr/publish';
import { RelayQueryError } from '@/lib/nostr/relay-query';
import { forgetRelayLists } from '@/lib/nostr/user-relays';
import { queryKeys } from '@/lib/query/keys';
import { MissingNotice } from '@/components/onboarding/MissingNotice';

type SaveState = { status: 'idle' | 'saved' | 'failed' | 'changed' | 'checkFailed' };

const sameList = (a: string[] | null, b: string[] | null) => JSON.stringify(a) === JSON.stringify(b);

export function MediaServers() {
  const t = useTranslations('settings.media');
  const tMissing = useTranslations('welcome.missing');
  const { pubkey } = useAuthStore();
  const queryClient = useQueryClient();
  const signerToast = useSignerErrorToast();
  const { data, isLoading, isError, isFetching, refetch } = useBlossomServers(pubkey);
  /** null until the user changes something: the list from the relays is shown */
  const [edited, setEdited] = useState<string[] | null>(null);
  const [input, setInput] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  /** the user saw that no list was found and said they have none */
  const [confirmedNew, setConfirmedNew] = useState(false);
  const missing = data === null && !confirmedNew;
  const platform = platformBlossom();
  const mirrors = edited ?? mirrorsOf(data ?? []);

  const add = (raw: string) => {
    const server = normalizeServer(raw);
    if (!server) return setInputError(t('invalid'));
    if (server === platform || mirrors.includes(server)) return setInputError(t('duplicate'));
    if (mirrors.length >= MAX_MIRRORS) return setInputError(t('tooMany', { max: MAX_MIRRORS }));
    setEdited([...mirrors, server]);
    setInput('');
    setInputError(null);
  };

  const [saveState, save, saving] = useActionState<SaveState>(async () => {
    if (!pubkey) return { status: 'failed' };
    try {
      // The newest list, read again: one found late or changed elsewhere is shown, never replaced
      const latest = await fetchBlossomServers(pubkey);
      if (data === undefined || !sameList(latest, data)) {
        queryClient.setQueryData(queryKeys.blossomServers(pubkey), latest);
        setEdited(null);
        return { status: 'changed' };
      }
      const { event, platform: answer } = await signAndPublish(serverListTemplate(mirrors));
      if (!answer.ok) {
        console.warn('[MediaServers] the platform relay refused the list:', answer.reason);
        return { status: 'failed' };
      }
      queryClient.setQueryData(queryKeys.blossomServers(pubkey), serversOf(event));
      setEdited(null);
      return { status: 'saved' };
    } catch (err) {
      if (err instanceof RelayQueryError) return { status: 'checkFailed' };
      if (!signerToast(err)) console.warn('[MediaServers] publish failed:', err);
      return { status: 'failed' };
    }
  }, { status: 'idle' });

  const suggestions = RECOMMENDED_MIRRORS.filter((s) => !mirrors.includes(s));

  return (
    <section className="flex flex-col gap-4" aria-labelledby="media-servers-heading">
      <h2 id="media-servers-heading" className="sr-only">{t('title')}</h2>
      <p className="text-sm text-text-secondary text-pretty">{t('intro')}</p>

      {isLoading && (
        <p className="flex items-center gap-2 text-sm text-text-muted"><Loader2 size={14} className="animate-spin" aria-hidden="true" />{t('loading')}</p>
      )}
      {isError && <p className="text-sm text-error text-pretty" role="alert">{t('unavailable')}</p>}
      {missing && (
        <MissingNotice
          what={tMissing('media')}
          retrying={isFetching}
          // A slow write relay may have left the relay list out too: look it up again as well
          onRetry={() => { forgetRelayLists(); void refetch(); }}
          onConfirm={() => setConfirmedNew(true)}
        />
      )}
      {saveState.status === 'changed' && edited === null && <p className="text-sm text-text-secondary text-pretty" role="status" data-testid="media-list-changed">{t('changed')}</p>}
      {!missing && (
        <>
          {data === null && edited === null && <p className="text-sm text-text-muted text-pretty">{t('defaults')}</p>}

          <ul className="flex flex-col divide-y divide-border border border-border rounded-lg" data-testid="media-server-list">
            <li className="flex items-center gap-3 px-4 py-3">
              <Server size={14} className="text-text-muted shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate font-mono text-sm text-text-primary">{platform}</span>
              <span className="shrink-0 text-xs text-text-muted">{t('platform')}</span>
            </li>
            {mirrors.map((server) => (
              <li key={server} className="flex items-center gap-3 px-4 py-3" data-testid="media-server-mirror">
                <Server size={14} className="text-text-muted shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate font-mono text-sm text-text-primary">{server}</span>
                <button
                  type="button"
                  onClick={() => setEdited(mirrors.filter((m) => m !== server))}
                  aria-label={t('remove', { server })}
                  className="shrink-0 flex items-center justify-center size-7 rounded-md text-text-muted bg-transparent border-none cursor-pointer hover:bg-bg-card hover:text-text-primary"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </li>
            ))}
            {mirrors.length === 0 && <li className="px-4 py-3 text-sm text-text-muted">{t('noMirrors')}</li>}
          </ul>

          <form
            className="flex flex-col gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              add(input);
            }}
          >
            <label htmlFor="media-server-input" className="text-sm font-medium text-text-secondary">{t('addLabel')}</label>
            <div className="flex gap-2">
              <input
                id="media-server-input"
                type="url"
                inputMode="url"
                value={input}
                onChange={(e) => { setInput(e.target.value); setInputError(null); }}
                placeholder="https://blossom.example.com"
                aria-invalid={inputError ? true : undefined}
                aria-describedby={inputError ? 'media-server-error' : undefined}
                className="min-w-0 flex-1 bg-bg-input border border-border rounded-md text-text-primary px-3 py-2 text-sm font-mono outline-none placeholder:text-text-muted focus:border-border-focus"
              />
              <button type="submit" className="shrink-0 flex items-center gap-1.5 text-sm font-medium text-text-primary bg-transparent border border-border rounded-md px-3 py-2 cursor-pointer hover:bg-bg-card">
                <Plus size={14} aria-hidden="true" />{t('add')}
              </button>
            </div>
            {inputError && <p id="media-server-error" className="text-xs text-error" role="alert">{inputError}</p>}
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
