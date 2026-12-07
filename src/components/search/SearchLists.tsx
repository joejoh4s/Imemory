'use client';

/**
 * The people and hashtags a search found, without the accounts and hashtags the viewer
 * muted (and accounts they block): the server cannot read the mute list, so they are hidden here
 * once it is loaded (useMuteFilter), like posts in PostGrid.
 */
import { useTranslations } from 'next-intl';
import { Avatar } from '@/components/ui/Avatar/Avatar';
import { Link } from '@/i18n/navigation';
import { useMuteFilter } from '@/hooks/useMuteFilter';
import { hashtagPath } from '@/lib/hashtags/rules';
import type { FoundPerson, FoundTag } from '@/lib/db/queries/search';

export function SearchPeople({ people }: { people: FoundPerson[] }) {
  const t = useTranslations('search');
  const hidden = useMuteFilter();
  const shown = people.filter((p) => !hidden({ pubkey: p.pubkey }));
  if (shown.length === 0) return <p className="text-sm text-text-muted">{t('noPeople')}</p>;
  return (
    <ul className="flex flex-col gap-2" data-testid="search-people">
      {shown.map((p) => {
        const label = p.displayName || p.name || p.platformName || (p.npub ? `${p.npub.slice(0, 16)}…` : p.pubkey.slice(0, 12));
        return (
          <li key={p.pubkey}>
            <Link href={`/profile/${p.npub ?? p.pubkey}`} className="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-bg-card no-underline">
              <Avatar src={p.avatarUrl ?? undefined} alt={label} size="sm" />
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold text-text-primary">{label}</span>
                {p.platformName && <span className="block truncate text-xs text-text-muted">@{p.platformName}</span>}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function SearchTags({ tags }: { tags: FoundTag[] }) {
  const t = useTranslations('search');
  const hidden = useMuteFilter();
  const shown = tags.filter((h) => !hidden({ hashtags: [h.tag] }));
  if (shown.length === 0) return <p className="text-sm text-text-muted">{t('noTags')}</p>;
  return (
    <ul className="flex flex-wrap gap-2" data-testid="search-tags">
      {shown.map((h) => (
        <li key={h.tag}>
          <Link href={hashtagPath(h.tag)} className="inline-flex items-center gap-1 rounded-full border border-border px-3 py-1 text-sm text-text-primary no-underline hover:border-border-focus">
            #{h.tag}
            <span className="text-xs text-text-muted">{t('tagPosts', { count: h.posts })}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
