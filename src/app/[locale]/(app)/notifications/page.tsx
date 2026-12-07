'use client';

/**
 * The notifications page: what other users did with the user's posts and comments (new since the
 * last visit marked). Opening the page marks it seen. Not a public page (noindex, layout.tsx).
 * Activity the user muted (the account, a word in a comment, the thread) is left out once the
 * mute list is loaded; the bell's count comes from the server, which cannot read the list.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@/i18n/navigation';
import { Avatar } from '@/components/ui/Avatar/Avatar';
import { Heart, MessageSquare, UserPlus, Bell, Zap, Repeat2, Reply, AtSign, SquareUser } from 'lucide-react';
import { Spinner } from '@/components/ui/Spinner/Spinner';
import { NOTIFICATIONS_QUERY_KEY } from '@/hooks/useUnreadNotifications';
import { useViewerPubkey } from '@/hooks/useViewerPubkey';
import { useMuteFilter } from '@/hooks/useMuteFilter';
import type { SocialItem, SocialKind } from '@/lib/notices/social';
import { plainTextOf } from '@/lib/mentions/rules';

/** What GET /api/notifications answers */
interface NotificationsPage {
  social: SocialItem[];
  /** sent back to POST /api/notifications/seen; null when the activity could not be read */
  socialSeenUntil: string | null;
  unread: { social: number };
  socialUnavailable?: boolean;
}

function formatRelative(dateStr: string, locale: string): string {
  const secs = Math.round((new Date(dateStr).getTime() - Date.now()) / 1000);
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const abs = Math.abs(secs);
  if (abs < 60) return rtf.format(secs, 'second');
  if (abs < 3600) return rtf.format(Math.round(secs / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(secs / 3600), 'hour');
  return rtf.format(Math.round(secs / 86400), 'day');
}

function shortPubkey(pubkey: string) {
  return pubkey.length > 16 ? `${pubkey.slice(0, 8)}…${pubkey.slice(-4)}` : pubkey;
}

const TYPE_ICON_CLS: Record<SocialKind, string> = {
  like:    'bg-[rgba(244,63,94,0.12)] text-rose-500',
  comment: 'bg-[rgba(108,99,255,0.12)] text-primary',
  reply:   'bg-[rgba(108,99,255,0.12)] text-primary',
  repost:  'bg-[rgba(34,197,94,0.12)] text-success',
  follow:  'bg-[rgba(34,197,94,0.12)] text-success',
  zap:     'bg-[rgba(245,158,11,0.12)] text-warning',
  tagged:  'bg-[rgba(108,99,255,0.12)] text-primary',
  mention: 'bg-[rgba(108,99,255,0.12)] text-primary',
};

const TYPE_ICON: Record<SocialKind, typeof Heart> = { like: Heart, comment: MessageSquare, reply: Reply, repost: Repeat2, follow: UserPlus, zap: Zap, tagged: SquareUser, mention: AtSign };

export default function NotificationsPage() {
  const t = useTranslations('notifications');
  const tc = useTranslations('common');
  const locale = useLocale();
  const pubkey = useViewerPubkey();
  const queryClient = useQueryClient();
  const pageKey = [...NOTIFICATIONS_QUERY_KEY, 'page', pubkey];

  // Loaded once per visit: the "new" marks compare with the last visit, which opening the page moves
  const query = useQuery({
    queryKey: pageKey,
    enabled: pubkey !== null,
    queryFn: async (): Promise<NotificationsPage> => {
      const res = await fetch('/api/notifications', { cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      return (await res.json()) as NotificationsPage;
    },
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const data = query.data;
  const muteFilter = useMuteFilter();
  const social = useMemo(
    () => (data?.social ?? []).filter((n) => muteFilter({ pubkey: n.actorPubkey, content: n.excerpt, threadIds: [n.postId], mentions: n.mentions }) === null),
    [data, muteFilter],
  );

  const refreshBell = () => queryClient.invalidateQueries({ queryKey: [...NOTIFICATIONS_QUERY_KEY, 'unread'] });

  // The activity is seen once the page has shown it: up to the read index's time of this list
  const seenSent = useRef(false);
  useEffect(() => {
    if (!data?.socialSeenUntil || seenSent.current) return;
    seenSent.current = true;
    void fetch('/api/notifications/seen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ until: data.socialSeenUntil }) })
      .then(refreshBell)
      .catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const loading = pubkey !== null && query.isPending;

  return (
    <div className="max-w-(--content-max-width) mx-auto px-4 py-6">
      <h1 className="font-display text-2xl font-bold text-text-primary mb-6 text-balance">{t('title')}</h1>

      {loading && (
        <div className="flex justify-center py-12"><Spinner size="lg" /></div>
      )}
      {query.isError && <p className="text-sm text-error py-4" role="alert">{t('loadFailed')}</p>}

      {data && (
          <section aria-label={t('title')} data-testid="social-notifications">
            {data.socialUnavailable && <p className="text-sm text-text-muted">{t('socialUnavailable')}</p>}
            {!data.socialUnavailable && social.length === 0 && (
              <div className="flex flex-col items-center gap-4 py-12 text-text-muted text-center">
                <Bell size={40} className="opacity-40" strokeWidth={1.5} aria-hidden="true" />
                <p>{t('empty')}</p>
              </div>
            )}
            {social.length > 0 && (
              <ul className="flex flex-col divide-y divide-border">
                {social.map((n) => {
                  const actorName = n.actorDisplayName ?? (n.actorPubkey ? shortPubkey(n.actorPubkey) : t('anonymous'));
                  const isNew = n.isNew;
                  const Icon = TYPE_ICON[n.type];
                  return (
                    <li key={n.id} data-testid="social-notification" data-type={n.type} data-new={isNew ? 'true' : 'false'} className="flex items-center gap-3 py-3">
                      <div className={`flex items-center justify-center rounded-full shrink-0 size-8 ${TYPE_ICON_CLS[n.type]}`}>
                        <Icon size={16} aria-hidden="true" />
                      </div>
                      <Avatar src={n.actorAvatarUrl ?? undefined} alt={actorName} size="sm" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm text-text-primary leading-normal">
                          <strong>{actorName}</strong>{' '}
                          {n.type === 'like' && t('liked')}
                          {n.type === 'comment' && t('commented')}
                          {n.type === 'reply' && t('replied')}
                          {n.type === 'tagged' && t('taggedYou')}
                          {n.type === 'mention' && t('mentionedYou')}
                          {n.type === 'repost' && t('reposted')}
                          {n.type === 'follow' && t('followed')}
                          {n.type === 'zap' && t('zapped', { sats: Math.floor((n.amountMsat ?? 0) / 1000) })}
                          {isNew && <span className="ml-2 text-[10px] font-semibold uppercase text-primary">{t('new')}</span>}
                        </p>
                        {n.excerpt && <p className="text-xs text-text-secondary mt-0.5 truncate">{plainTextOf(n.excerpt, n.mentions)}</p>}
                        <p className="text-xs text-text-muted mt-0.5">{formatRelative(n.createdAt, locale)}</p>
                      </div>
                      {n.postId && (
                        <Link href={`/post/${n.postId}`} className="text-xs text-primary no-underline hover:underline shrink-0">
                          {tc('view')}
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
      )}
    </div>
  );
}
