'use client';

/**
 * Settings → Name: the user's `name@domain` on this platform (NIP-05). Taking a name,
 * renaming, taking a held name back and letting it go go through /api/names with a fresh NIP-98
 * signature; the name then takes effect when the user signs it into their kind 0 (`nip05`), which
 * this page does next (from the newest profile, other fields kept: saveProfile). Letting it go
 * offers to remove it from the profile too.
 */
import { useCallback, useEffect, useState } from 'react';
import { useFormatter, useTranslations } from 'next-intl';
import { AtSign, BadgeCheck } from 'lucide-react';
import { Button } from '@/components/ui/Button/Button';
import { useViewerPubkey } from '@/hooks/useViewerPubkey';
import { useUIStore } from '@/stores/uiStore';
import { useAuthStore } from '@/stores/authStore';
import { useSignerErrorToast } from '@/hooks/useSignerErrorToast';
import { authFetch } from '@/lib/auth/auth-fetch';
import { loadProfile, saveProfile } from '@/lib/nostr/profile';
import { RelayQueryError } from '@/lib/nostr/relay-query';
import { NAME_MAX, nameError, normalizeName } from '@/lib/names/rules';

interface NameApiState {
  domain: string;
  current: { name: string; nip05: string; since: string } | null;
  cooldownUntil: string | null;
  held: { name: string; heldUntil: string }[];
}

type Check = { name: string; available: boolean; reason?: string } | null;

const CHECK_DELAY_MS = 400;

/** Through authFetch: an expired session is renewed with NIP-98, as on the other settings pages */
async function fetchNames(): Promise<NameApiState> {
  const res = await authFetch('/api/names', { cache: 'no-store' });
  if (!res.ok) throw new Error(String(res.status));
  return (await res.json()) as NameApiState;
}

export function NameSettings({ onProfileSigned }: { onProfileSigned?: (eventId: string) => void } = {}) {
  const t = useTranslations('names');
  const format = useFormatter();
  const viewer = useViewerPubkey();
  const addToast = useUIStore((s) => s.addToast);
  const updateProfile = useAuthStore((s) => s.updateProfile);
  const signerToast = useSignerErrorToast();

  const [state, setState] = useState<NameApiState | null>(null);
  const [loadError, setLoadError] = useState(false);
  /** the kind 0's nip05 now (undefined: not read yet; null: the relay did not answer) */
  const [profileNip05, setProfileNip05] = useState<string | null | undefined>(undefined);
  const [input, setInput] = useState('');
  const [check, setCheck] = useState<Check>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(
    () =>
      fetchNames().then(
        (s) => {
          setState(s);
          setLoadError(false);
        },
        () => setLoadError(true),
      ),
    [],
  );

  useEffect(() => {
    if (!viewer) return;
    fetchNames().then(setState, () => setLoadError(true));
    loadProfile(viewer)
      .then(({ fields }) => setProfileNip05(fields.nip05 || ''))
      .catch(() => setProfileNip05(null));
  }, [viewer]);

  // Availability as the user types (rules first, here; then the server)
  const typed = normalizeName(input);
  const localError = typed ? nameError(typed) : null;
  useEffect(() => {
    if (!typed || localError) return;
    let cancelled = false;
    const id = setTimeout(() => {
      // A failed check says so (too many checks, or no answer), never "Checking…" for good
      authFetch(`/api/names?check=${encodeURIComponent(typed)}`, { cache: 'no-store' })
        .then(async (r): Promise<Check> => (r.ok ? ((await r.json()) as Check) : { name: typed, available: false, reason: r.status === 429 ? 'rate_limited' : 'check_failed' }))
        .catch((): Check => ({ name: typed, available: false, reason: 'check_failed' }))
        .then((c) => !cancelled && setCheck(c));
    }, CHECK_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [typed, localError]);
  const shownCheck = check && check.name === typed && !localError ? check : null;

  /** Write `nip05` into the user's kind 0 (empty removes it); false when it did not work */
  const writeProfile = useCallback(async (nip05: string): Promise<boolean> => {
    if (!viewer) return false;
    try {
      const { event, platform } = await saveProfile(viewer, { nip05 });
      if (!platform.ok) throw new Error(platform.reason ?? 'refused');
      onProfileSigned?.(event.id);
      setProfileNip05(nip05);
      updateProfile({ nip05: nip05 || null });
      return true;
    } catch (err) {
      if (err instanceof RelayQueryError) addToast(t('errors.profileUnavailable'), 'error', 8000);
      else if (!signerToast(err)) addToast(t('errors.profileNotSaved'), 'error', 8000);
      return false;
    }
  }, [viewer, addToast, signerToast, t, updateProfile, onProfileSigned]);

  const explain = (body: { error?: string; until?: string }) => {
    if (body.error === 'cooldown') {
      return body.until ? t('errors.cooldown', { date: format.dateTime(new Date(body.until), { dateStyle: 'medium' }) }) : t('errors.cooldownNoDate');
    }
    return t.has(`errors.${body.error}`) ? t(`errors.${body.error}`) : t('errors.failed');
  };

  async function take(name: string) {
    if (!state || busy) return;
    if (state.current && !window.confirm(t('renameConfirm', { old: state.current.nip05 }))) return;
    setBusy(true);
    setMessage(null);
    try {
      const body = JSON.stringify({ name });
      const res = await authFetch('/api/names', { method: 'POST', fresh: true, headers: { 'Content-Type': 'application/json' }, body });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; nip05?: string; error?: string; until?: string };
      if (!res.ok || !data.nip05) {
        setMessage(explain(data));
        return;
      }
      setInput('');
      setCheck(null);
      await load();
      // Takes effect once it is in the profile the user signs
      if (await writeProfile(data.nip05)) addToast(t('taken', { nip05: data.nip05 }), 'success', 6000);
    } catch (err) {
      if (!signerToast(err)) setMessage(t('errors.failed'));
    } finally {
      setBusy(false);
    }
  }

  async function release() {
    if (!state?.current || busy) return;
    if (!window.confirm(t('releaseConfirm', { nip05: state.current.nip05 }))) return;
    const nip05 = state.current.nip05;
    setBusy(true);
    setMessage(null);
    try {
      const res = await authFetch('/api/names', { method: 'DELETE', fresh: true, headers: { 'Content-Type': 'application/json' }, body: '{}' });
      if (!res.ok) {
        setMessage(explain((await res.json().catch(() => ({}))) as { error?: string }));
        return;
      }
      await load();
      // The profile still names it: offer to take it out (it no longer shows as verified anyway)
      if (profileNip05?.toLowerCase() === nip05) await writeProfile('');
      addToast(t('released'), 'success');
    } catch (err) {
      if (!signerToast(err)) setMessage(t('errors.failed'));
    } finally {
      setBusy(false);
    }
  }

  if (!viewer) return null;
  if (loadError) {
    return (
      <div className="space-y-2">
        <p role="alert" className="text-sm text-rose-500">{t('errors.load')}</p>
        <Button variant="secondary" onClick={() => void load()}>{t('retry')}</Button>
      </div>
    );
  }
  if (!state) return <p className="text-sm text-text-muted" role="status">{t('loading')}</p>;

  const date = (iso: string) => format.dateTime(new Date(iso), { dateStyle: 'medium' });
  const inProfile = state.current && profileNip05?.toLowerCase() === state.current.nip05;
  const reason = localError ?? (shownCheck && !shownCheck.available ? shownCheck.reason : null);
  return (
    <section aria-labelledby="name-heading" className="space-y-5" data-testid="name-settings">
      <div className="space-y-2">
        <h2 id="name-heading" className="text-lg font-semibold text-text-primary">{t('title')}</h2>
        <p className="text-sm text-text-secondary text-pretty">{t('intro', { domain: state.domain })}</p>
      </div>

      {state.current ? (
        <div className="space-y-2 rounded-lg border border-border p-4" data-testid="name-current">
          <p className="flex items-center gap-2 text-base font-semibold text-text-primary">
            <AtSign size={16} aria-hidden="true" />
            <span data-testid="name-current-nip05">{state.current.nip05}</span>
            {inProfile && <BadgeCheck size={16} className="text-primary" role="img" aria-label={t('verified')} />}
          </p>
          <p className="text-xs text-text-muted">{t('since', { date: date(state.current.since) })}</p>
          {profileNip05 === null ? (
            <p className="text-xs text-text-muted">{t('errors.profileUnavailable')}</p>
          ) : profileNip05 !== undefined && !inProfile ? (
            <div className="space-y-2">
              <p className="text-xs text-amber-600 text-pretty" data-testid="name-not-in-profile">{t('notInProfile')}</p>
              <Button variant="secondary" disabled={busy} onClick={() => void writeProfile(state.current!.nip05)}>{t('writeProfile')}</Button>
            </div>
          ) : null}
          <button type="button" className="text-xs text-rose-500 hover:underline bg-transparent disabled:opacity-50" disabled={busy} onClick={() => void release()} data-testid="name-release">
            {t('release')}
          </button>
        </div>
      ) : (
        <p className="text-sm text-text-muted">{t('none')}</p>
      )}

      {state.cooldownUntil ? (
        <p className="text-sm text-text-muted" data-testid="name-cooldown">{t('cooldown', { date: date(state.cooldownUntil) })}</p>
      ) : (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed && !localError) void take(typed);
          }}
        >
          <label htmlFor="name-input" className="block text-sm font-medium text-text-primary">{state.current ? t('newName') : t('chooseName')}</label>
          <div className="flex items-center gap-2">
            <input
              id="name-input"
              className="min-w-0 flex-1 rounded-md border border-border bg-bg-input px-3 py-2 text-sm text-text-primary outline-none focus:border-border-focus"
              value={input}
              maxLength={NAME_MAX}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setInput(e.target.value)}
              placeholder={t('placeholder')}
              aria-describedby="name-help"
            />
            <span className="shrink-0 text-sm text-text-muted">@{state.domain}</span>
          </div>
          <p id="name-help" className="text-xs text-text-muted text-pretty" aria-live="polite" data-testid="name-check">
            {!typed ? t('help') : reason ? t(`errors.${reason}`) : shownCheck?.available ? t('available', { nip05: `${typed}@${state.domain}` }) : t('checking')}
          </p>
          <Button type="submit" disabled={busy || !shownCheck?.available}>{state.current ? t('rename') : t('take')}</Button>
        </form>
      )}

      {state.held.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-text-primary">{t('heldTitle')}</h3>
          <ul className="divide-y divide-border">
            {state.held.map((h) => (
              <li key={h.name} className="flex items-center justify-between gap-3 py-2 text-sm" data-testid="name-held">
                <span className="truncate text-text-secondary">{h.name}@{state.domain} · {t('heldUntil', { date: date(h.heldUntil) })}</span>
                <Button variant="secondary" disabled={busy || state.cooldownUntil !== null} onClick={() => void take(h.name)}>{t('takeBack')}</Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {message && <p role="alert" className="text-sm text-rose-500">{message}</p>}
      <p className="text-xs text-text-muted text-pretty">{t('rules')}</p>
    </section>
  );
}
