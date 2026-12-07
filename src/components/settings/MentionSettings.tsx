'use client';

/**
 * Settings → Tags and mentions: who may tag or mention the user on this platform
 * (everyone, accounts they follow, no one; PUT /api/mentions/settings) and the posts and
 * comments that tag them, each with "Remove" (POST /api/mentions/removals, cannot be undone).
 * Both are the platform's data and affect only this platform: the page says so. A removal is
 * shown as done once the read index has it (other pages read that), and the list leaves out what
 * the viewer's mutes hide (useMuteFilter), like the other lists.
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { SquareUser } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/Button/Button';
import { useUIStore } from '@/stores/uiStore';
import { useViewerPubkey } from '@/hooks/useViewerPubkey';
import { useMuteFilter } from '@/hooks/useMuteFilter';
import { takeTagOff } from '@/stores/removedTagStore';
import { MENTION_ALLOW, type MentionAllow } from '@/lib/mentions/settings';
import { ControlError, fetchMentionSetting, saveMentionSetting, waitForMentionControlsCopy } from '@/lib/mentions/controls-client';
import type { MyMention } from '@/lib/db/queries/mentions';

type Load = 'loading' | 'ready' | 'error';

/** One page of the user's tags (GET /api/mentions/mine) */
async function loadMine(before: string | null): Promise<{ items: MyMention[]; next: string | null }> {
  const res = await fetch(`/api/mentions/mine${before ? `?before=${encodeURIComponent(before)}` : ''}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`mentions: HTTP ${res.status}`);
  return (await res.json()) as { items: MyMention[]; next: string | null };
}

export function MentionSettings() {
  const t = useTranslations('mentions.settings');
  const tm = useTranslations('mentions');
  const { addToast } = useUIStore();
  const viewer = useViewerPubkey();
  const muteFilter = useMuteFilter();

  const [allow, setAllow] = useState<MentionAllow | null>(null);
  const [saving, setSaving] = useState(false);
  const [items, setItems] = useState<MyMention[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [status, setStatus] = useState<Load>('loading');
  const [removing, setRemoving] = useState<string | null>(null);

  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!viewer) return;
    let alive = true;
    Promise.all([fetchMentionSetting(), loadMine(null)])
      .then(([setting, page]) => {
        if (!alive) return;
        setAllow(setting);
        setItems(page.items);
        setNext(page.next);
        setStatus('ready');
      })
      .catch(() => {
        if (alive) setStatus('error');
      });
    return () => {
      alive = false;
    };
  }, [viewer, attempt]);

  const choose = async (value: MentionAllow) => {
    if (value === allow || saving) return;
    const before = allow;
    setAllow(value);
    setSaving(true);
    try {
      await saveMentionSetting(value);
      addToast(t('saved'), 'success');
    } catch (err) {
      setAllow(before);
      addToast(err instanceof ControlError && err.code === 'rate_limited' ? tm('tooManyChanges') : t('saveFailed'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const more = async () => {
    if (!next) return;
    try {
      const page = await loadMine(next);
      setItems((list) => [...list, ...page.items.filter((i) => !list.some((x) => x.eventId === i.eventId))]);
      setNext(page.next);
    } catch {
      addToast(t('loadFailed'), 'error');
    }
  };

  const remove = async (item: MyMention) => {
    if (!viewer || removing) return;
    if (!window.confirm(tm(item.kind === 20 ? 'removeConfirmPost' : 'removeConfirmComment'))) return;
    setRemoving(item.eventId);
    try {
      const xact = await takeTagOff(viewer, item.eventId);
      // Pages read the read index's copy: done once it has the removal (or the wait is over)
      if (xact !== undefined) await waitForMentionControlsCopy(xact);
      setItems((list) => list.filter((i) => i.eventId !== item.eventId));
      addToast(tm('removed'), 'success');
    } catch (err) {
      addToast(err instanceof ControlError && err.code === 'rate_limited' ? tm('tooManyChanges') : tm('removeFailed'), 'error');
    } finally {
      setRemoving(null);
    }
  };

  const shown = useMemo(
    () => items.filter((i) => muteFilter({ pubkey: i.authorPubkey, content: i.text, threadIds: [i.eventId, i.postId] }) === null),
    [items, muteFilter],
  );

  if (!viewer) return null;
  return (
    <section aria-labelledby="mentions-heading" className="space-y-6" data-testid="mention-settings">
      <div className="space-y-2">
        <h2 id="mentions-heading" className="text-lg font-semibold text-text-primary">{t('title')}</h2>
        <p className="text-sm text-text-secondary text-pretty">{t('intro')}</p>
      </div>
      {status === 'error' ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-rose-500">{t('loadFailed')}</p>
          <Button variant="secondary" onClick={() => { setStatus('loading'); setAttempt((n) => n + 1); }}>{t('retry')}</Button>
        </div>
      ) : status === 'loading' ? (
        <p className="text-sm text-text-muted" role="status">{t('loading')}</p>
      ) : (
        <>
          <fieldset className="space-y-2" disabled={saving}>
            <legend className="text-sm font-medium text-text-primary mb-2">{t('allowLabel')}</legend>
            {MENTION_ALLOW.map((value) => (
              <label key={value} className="flex items-center gap-2 text-sm text-text-primary">
                <input
                  type="radio"
                  name="mention-allow"
                  value={value}
                  checked={allow === value}
                  onChange={() => void choose(value)}
                  data-testid={`mention-allow-${value}`}
                />
                {t(value)}
              </label>
            ))}
          </fieldset>

          <div className="space-y-2">
            <h3 className="text-base font-semibold text-text-primary">{t('listTitle')}</h3>
            <p className="text-sm text-text-secondary text-pretty">{t('listIntro')}</p>
            {shown.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-8 text-center text-text-muted">
                <SquareUser size={28} strokeWidth={1.5} className="opacity-40" aria-hidden="true" />
                <p className="text-sm text-pretty">{t('empty')}</p>
              </div>
            ) : (
              <ul className="divide-y divide-border" data-testid="my-mentions">
                {shown.map((item) => {
                  const kind = t(item.kind === 20 ? 'post' : 'comment');
                  const href = item.kind === 20 ? `/post/${item.postId}` : `/post/${item.postId}#comment-${item.eventId}`;
                  return (
                    <li key={item.eventId} className="flex items-start justify-between gap-3 py-3" data-testid="my-mention">
                      <div className="min-w-0 flex-1">
                        <p className="text-xs text-text-muted">
                          {kind} · <Link href={`/profile/${item.authorNpub}`} className="text-text-secondary no-underline hover:text-primary">{item.authorName}</Link>
                        </p>
                        <p className="text-sm text-text-primary truncate">{item.text}</p>
                        <Link href={href} className="text-xs text-primary no-underline hover:underline">{t('view')}</Link>
                      </div>
                      <button
                        type="button"
                        className="shrink-0 rounded-full border border-border px-3 py-1.5 text-xs text-text-secondary hover:text-text-primary disabled:opacity-50"
                        disabled={removing !== null}
                        onClick={() => void remove(item)}
                        aria-label={t('removeItem', { name: item.authorName, kind })}
                        data-testid="my-mention-remove"
                      >
                        {t('remove')}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {next && <Button variant="secondary" onClick={() => void more()}>{t('more')}</Button>}
          </div>
        </>
      )}
    </section>
  );
}
