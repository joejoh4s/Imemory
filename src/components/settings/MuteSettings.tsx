'use client';

/**
 * Settings → Muted: the user's NIP-51 mute list (kind 10000). Words and hashtags are
 * added here (accounts and threads from the menus on posts, comments and profiles); every item can
 * be removed. What this App adds is encrypted to the user's own key, so the people muted are not
 * told; public items another app added are listed as such. When the private part cannot be read
 * here (another app's older format) only the public items are listed and nothing can be added.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { Hash, MessageSquareOff, Type, VolumeX, X } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { Avatar } from '@/components/ui/Avatar/Avatar';
import { Button } from '@/components/ui/Button/Button';
import { useViewerPubkey } from '@/hooks/useViewerPubkey';
import { useUIStore } from '@/stores/uiStore';
import { muteInputError, muteKey, muteMessageKey, useMuteStore, type MuteEntry, type MuteItemName } from '@/stores/muteStore';
import { listErrorCode } from '@/stores/own-list-store';
import { MAX_PROFILES_BY_PUBKEY, PUBKEY_HEX, type ProfileSummary } from '@/lib/profiles/summary';

/** Longest word or hashtag accepted here */
export const MAX_MUTE_TEXT = 100;

const GROUPS: { name: MuteItemName; title: string; icon: typeof Hash }[] = [
  { name: 'p', title: 'accounts', icon: VolumeX },
  { name: 't', title: 'hashtags', icon: Hash },
  { name: 'word', title: 'words', icon: Type },
  { name: 'e', title: 'threads', icon: MessageSquareOff },
];

/**
 * Names and avatars of the muted accounts, 50 at a time. Only valid keys are asked for (another
 * app may have stored something else); a batch that fails is not asked for again on this visit
 * (those accounts show their key), so the next batch still loads.
 */
export function useProfiles(pubkeys: string[]): Map<string, ProfileSummary | null> {
  const [profiles, setProfiles] = useState<Map<string, ProfileSummary | null>>(() => new Map());
  const missing = pubkeys.filter((p) => PUBKEY_HEX.test(p) && !profiles.has(p)).slice(0, MAX_PROFILES_BY_PUBKEY).join(',');
  useEffect(() => {
    if (!missing) return;
    let cancelled = false;
    const asked = missing.split(',');
    fetch(`/api/users/profiles?pubkeys=${missing}`)
      .then((r) => (r.ok ? (r.json() as Promise<{ profiles: ProfileSummary[] }>) : { profiles: [] }))
      .catch(() => ({ profiles: [] as ProfileSummary[] }))
      .then(({ profiles: found }) => {
        if (cancelled) return;
        const byKey = new Map(found.map((p) => [p.pubkey, p] as const));
        setProfiles((prev) => new Map([...prev, ...asked.map((p) => [p, byKey.get(p) ?? null] as const)]));
      });
    return () => {
      cancelled = true;
    };
  }, [missing]);
  return profiles;
}

export function shortKey(text: string): string {
  return text.length > 20 ? `${text.slice(0, 12)}…${text.slice(-6)}` : text;
}

export function MuteSettings() {
  const t = useTranslations();
  const viewer = useViewerPubkey();
  const addToast = useUIStore((s) => s.addToast);
  const status = useMuteStore((s) => (s.pubkey === viewer ? s.status : 'idle'));
  const error = useMuteStore((s) => s.error);
  const view = useMuteStore((s) => s.view);
  const pending = useMuteStore((s) => s.pending);
  const load = useMuteStore((s) => s.load);
  const mute = useMuteStore((s) => s.mute);
  const unmute = useMuteStore((s) => s.unmute);
  const [kind, setKind] = useState<'word' | 't'>('word');
  const [text, setText] = useState('');
  const [inputError, setInputError] = useState<'empty' | 'hashtag' | null>(null);

  useEffect(() => {
    if (viewer) void load(viewer);
  }, [viewer, load]);

  const accounts = view.entries.filter((e) => e.name === 'p').map((e) => e.value);
  const profiles = useProfiles(status === 'ready' ? accounts : []);

  if (!viewer) return null;

  if (status === 'error') {
    return (
      <div className="flex flex-col items-start gap-3" role="alert" data-testid="mutes-error">
        <p className="text-sm text-text-secondary m-0">{t(muteMessageKey(error ?? 'failed'))}</p>
        <Button variant="secondary" onClick={() => void load(viewer, true)}>
          {t('mutes.retry')}
        </Button>
      </div>
    );
  }
  if (status !== 'ready') {
    return <p className="text-sm text-text-muted" data-testid="mutes-loading">{t('mutes.loading')}</p>;
  }

  const saveError = (err: unknown) => addToast(t(muteMessageKey(listErrorCode(err), true)), 'error', 6000);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const value = text.trim();
    if (!value) return;
    const invalid = muteInputError(kind, value);
    setInputError(invalid);
    if (invalid) return;
    try {
      await mute(viewer, kind, value);
      setText('');
    } catch (err) {
      saveError(err);
    }
  };

  const remove = async (entry: MuteEntry) => {
    try {
      await unmute(viewer, entry.name, entry.value);
    } catch (err) {
      saveError(err);
    }
  };

  const label = (entry: MuteEntry) => {
    if (entry.name === 'p') {
      const p = profiles.get(entry.value);
      const name = p?.displayName || p?.name || shortKey(p?.npub ?? entry.value);
      return (
        <Link href={`/profile/${p?.npub ?? entry.value}`} className="flex items-center gap-2 min-w-0 text-text-primary no-underline hover:text-primary">
          <Avatar src={p?.avatarUrl ?? undefined} alt={name} size="xs" />
          <span className="truncate">{name}</span>
        </Link>
      );
    }
    if (entry.name === 'e') {
      return (
        <Link href={`/post/${entry.value}`} className="truncate text-text-primary no-underline hover:text-primary">
          {t('mutes.threadOf', { id: shortKey(entry.value) })}
        </Link>
      );
    }
    return <span className="truncate text-text-primary">{entry.name === 't' ? `#${entry.value}` : entry.value}</span>;
  };

  return (
    <section data-testid="mute-settings" className="flex flex-col gap-6">
      <div>
        <h2 className="text-base font-semibold text-text-primary mb-1">{t('mutes.title')}</h2>
        <p className="text-sm text-text-secondary m-0 text-pretty">{t('mutes.intro')}</p>
      </div>

      {view.locked && (
        <p className="text-sm text-warning m-0" role="note" data-testid="mutes-locked">{t('mutes.lockedNote')}</p>
      )}

      <form onSubmit={add} className="flex flex-wrap items-center gap-2" data-testid="mute-add">
        <select
          value={kind}
          onChange={(e) => setKind(e.target.value as 'word' | 't')}
          aria-label={t('mutes.addKind')}
          className="rounded-lg border border-border bg-bg-input px-3 py-2 text-sm text-text-primary"
        >
          <option value="word">{t('mutes.kindWord')}</option>
          <option value="t">{t('mutes.kindHashtag')}</option>
        </select>
        <input
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setInputError(null);
          }}
          aria-invalid={inputError !== null}
          maxLength={MAX_MUTE_TEXT}
          placeholder={kind === 'word' ? t('mutes.wordPlaceholder') : t('mutes.hashtagPlaceholder')}
          aria-label={kind === 'word' ? t('mutes.kindWord') : t('mutes.kindHashtag')}
          className="flex-1 min-w-40 rounded-lg border border-border bg-bg-input px-3 py-2 text-sm text-text-primary placeholder:text-text-muted"
          disabled={view.locked}
        />
        <Button type="submit" variant="secondary" disabled={view.locked || text.trim() === '' || pending.length > 0}>
          {t('mutes.add')}
        </Button>
        {inputError && (
          <p className="w-full text-xs text-error m-0" role="alert" data-testid="mute-input-error">
            {t(inputError === 'hashtag' ? 'mutes.invalidHashtag' : 'mutes.emptyInput')}
          </p>
        )}
        <p className="w-full text-xs text-text-muted m-0">{t('mutes.wordHelp')}</p>
      </form>

      {view.entries.length === 0 ? (
        <p className="text-sm text-text-muted m-0" data-testid="mutes-empty">{t('mutes.empty')}</p>
      ) : (
        GROUPS.map(({ name, title, icon: Icon }) => {
          const entries = view.entries.filter((e) => e.name === name);
          if (entries.length === 0) return null;
          return (
            <div key={name} data-testid={`mutes-${title}`}>
              <h3 className="flex items-center gap-2 text-sm font-semibold text-text-secondary mb-2">
                <Icon size={14} aria-hidden="true" /> {t(`mutes.${title}`)}
              </h3>
              <ul className="flex flex-col divide-y divide-border m-0 p-0 list-none">
                {entries.map((entry) => (
                  <li key={muteKey(entry.name, entry.value)} className="flex items-center gap-3 py-2 text-sm" data-testid="mute-entry">
                    <div className="flex-1 min-w-0 flex items-center gap-2">
                      {label(entry)}
                      {!entry.private && <span className="shrink-0 text-[10px] uppercase text-text-muted border border-border rounded-full px-1.5">{t('mutes.public')}</span>}
                    </div>
                    <button
                      type="button"
                      className="shrink-0 inline-flex items-center gap-1 text-xs text-text-muted hover:text-text-primary bg-transparent disabled:opacity-50"
                      onClick={() => void remove(entry)}
                      disabled={pending.includes(muteKey(entry.name, entry.value))}
                      aria-label={t('mutes.removeItem', { item: entry.name === 't' ? `#${entry.value}` : entry.value })}
                    >
                      <X size={12} aria-hidden="true" /> {t('mutes.remove')}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })
      )}
    </section>
  );
}
