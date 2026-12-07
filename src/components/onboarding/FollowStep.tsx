'use client';

/**
 * Walkthrough step 4: pick hashtags, see the platform
 * users who posted most with them (GET /api/onboarding/authors), tick whom to follow; nothing is
 * ticked for the user. One kind 3 for all of them (followMany: from the newest list there is,
 * other clients' entries kept). With no list found, the user first retries or confirms.
 * Muted accounts are hidden here (the server cannot read the mute list).
 */
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { NostrEvent } from 'nostr-tools';
import { Check } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar/Avatar';
import { Button } from '@/components/ui/Button/Button';
import { useMuteFilter } from '@/hooks/useMuteFilter';
import { useSignerErrorToast } from '@/hooks/useSignerErrorToast';
import { authFetch } from '@/lib/auth/auth-fetch';
import { followedBy, followMany } from '@/lib/nostr/follows';
import { RelayQueryError } from '@/lib/nostr/relay-query';
import type { PopularTag, SuggestedAuthor } from '@/lib/db/queries/onboarding';
import { MAX_PICKED_TAGS as MAX_PICKED } from '@/lib/onboarding/limits';
import { MissingNotice } from './MissingNotice';

export interface FollowStepProps {
  pubkey: string;
  tags: PopularTag[];
  current: NostrEvent | null;
  confirmedNew: boolean;
  retrying: boolean;
  onRetry: () => void;
  onConfirmNew: () => void;
  onFollowed: (event: NostrEvent) => void;
}

const authorLabel = (a: SuggestedAuthor) => a.displayName || a.name || a.platformName || `${(a.npub ?? a.pubkey).slice(0, 16)}…`;

export function FollowStep({ pubkey, tags, current, confirmedNew, retrying, onRetry, onConfirmNew, onFollowed }: FollowStepProps) {
  const t = useTranslations('welcome');
  const signerToast = useSignerErrorToast();
  const hidden = useMuteFilter();
  const [picked, setPicked] = useState<string[]>([]);
  const [authors, setAuthors] = useState<SuggestedAuthor[] | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const following = new Set(followedBy(current));
  const shown = (authors ?? []).filter((a) => !hidden({ pubkey: a.pubkey }));
  const toFollow = shown.filter((a) => ticked.has(a.pubkey) && !following.has(a.pubkey)).map((a) => a.pubkey);

  if (tags.length === 0) return <p className="m-0 text-sm text-text-secondary" data-testid="no-tags">{t('follows.noTags')}</p>;

  const togglePick = (tag: string) => {
    setPicked((p) => (p.includes(tag) ? p.filter((x) => x !== tag) : p.length < MAX_PICKED ? [...p, tag] : p));
    setAuthors(null);
  };

  const find = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(`/api/onboarding/authors?${picked.map((tag) => `tag=${encodeURIComponent(tag)}`).join('&')}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      setAuthors(((await res.json()) as { authors: SuggestedAuthor[] }).authors);
    } catch {
      setError(t('follows.loadFailed'));
    } finally {
      setLoading(false);
    }
  };

  const follow = async () => {
    setSaving(true);
    setError(null);
    setInfo(null);
    try {
      const done = await followMany(pubkey, toFollow);
      if (done && !done.platform.ok) throw new Error(t('relayRefused'));
      setTicked(new Set());
      if (done) onFollowed(done.event);
      else {
        // The newest list (read just now) follows them all already: show it
        setInfo(t('follows.alreadyAll'));
        onRetry();
      }
    } catch (err) {
      if (err instanceof RelayQueryError) setError(t('relayUnavailable'));
      else if (!signerToast(err)) setError(err instanceof Error ? err.message : t('failed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-4 text-sm" data-testid="step-follows-form">
      <div>
        <p className="m-0 mb-2 text-text-secondary">{t('follows.pickTags', { max: MAX_PICKED })}</p>
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0" data-testid="welcome-tags">
          {tags.map((h) => {
            const on = picked.includes(h.tag);
            return (
              <li key={h.tag}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => togglePick(h.tag)}
                  disabled={!on && picked.length >= MAX_PICKED}
                  className={`cursor-pointer rounded-full border px-3 py-1 disabled:cursor-not-allowed disabled:opacity-50 ${on ? 'border-primary bg-primary text-white' : 'border-border text-text-primary hover:border-border-focus'}`}
                >
                  #{h.tag}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <div>
        <Button size="sm" variant="secondary" onClick={find} loading={loading} disabled={picked.length === 0} data-testid="welcome-find-authors">
          {t('follows.find')}
        </Button>
      </div>

      {authors && (shown.length === 0 ? (
        <p className="m-0 text-text-muted" data-testid="no-authors">{t('follows.noAuthors')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1 p-0" data-testid="welcome-authors">
          {shown.map((a) => {
            const already = following.has(a.pubkey);
            const label = authorLabel(a);
            return (
              <li key={a.pubkey}>
                <label className={`flex items-center gap-3 rounded-lg px-2 py-1.5 ${already ? '' : 'cursor-pointer hover:bg-bg-card-hover'}`}>
                  <input
                    type="checkbox"
                    checked={already || ticked.has(a.pubkey)}
                    disabled={already}
                    onChange={(e) => setTicked((s) => { const n = new Set(s); if (e.target.checked) n.add(a.pubkey); else n.delete(a.pubkey); return n; })}
                    aria-label={label}
                  />
                  <Avatar src={a.avatarUrl ?? undefined} alt={label} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-text-primary">{label}</span>
                    <span className="block truncate text-xs text-text-muted">
                      {a.platformName ? `@${a.platformName} · ` : ''}{t('follows.posts', { count: a.posts })}
                    </span>
                  </span>
                  {already && <span className="flex items-center gap-1 text-xs text-text-muted"><Check size={12} aria-hidden="true" />{t('follows.already')}</span>}
                </label>
              </li>
            );
          })}
        </ul>
      ))}

      {toFollow.length > 0 && current === null && !confirmedNew && (
        <MissingNotice what={t('missing.follows')} retrying={retrying} onRetry={onRetry} onConfirm={onConfirmNew} />
      )}
      {error && <p role="alert" className="m-0 text-rose-500">{error}</p>}
      {info && <p role="status" className="m-0 text-text-secondary">{info}</p>}
      {authors && shown.length > 0 && (
        <div>
        <Button onClick={follow} loading={saving} disabled={toFollow.length === 0 || (current === null && !confirmedNew)} data-testid="welcome-follow">
            {t('follows.follow', { count: toFollow.length })}
          </Button>
        </div>
      )}
    </div>
  );
}
