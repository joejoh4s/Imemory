/**
 * Search (Server Component): `/{locale}/search?q=` finds people, hashtags
 * and posts (src/lib/db/queries/search.ts), rendered on the server, `noindex`. Later pages of posts
 * are real links (`&page=`).
 *
 * - The query is never logged or stored (not in the title either); rate limited per IP and per
 *   signed-in account (Valkey), one shared bucket when the IP is not known.
 * - Blocks are applied on the server (accounts blocked either way leave everything), mutes in the
 *   browser (PostGrid, SearchPeople, SearchTags). Disabled hashtags are never found.
 */
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import { Search as SearchIcon } from 'lucide-react';
import { prisma } from '@/lib/db/prisma';
import { getSessionPubkey } from '@/lib/auth/session';
import { ipKey, limiters, overLimit } from '@/lib/auth/rate-limit';
import { viewerBlocks } from '@/lib/blocks/read-filter';
import { disabledHashtags } from '@/lib/hashtags/disabled';
import { SEARCH_MAX_PAGES, searchHashtags, searchPeople, searchPosts } from '@/lib/db/queries/search';
import { MAX_QUERY_CHARS } from '@/lib/search/tokens';
import { NOINDEX, pageAlternates } from '@/lib/seo/site';
import { PostGrid } from '@/components/post/PostGrid/PostGrid';
import { SearchForm } from '@/components/search/SearchForm';
import { SearchPeople, SearchTags } from '@/components/search/SearchLists';
import { Link } from '@/i18n/navigation';

export const dynamic = 'force-dynamic';

interface SearchPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ q?: string | string[]; page?: string | string[] }>;
}

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

export async function generateMetadata({ params }: SearchPageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'search' });
  return { title: t('title'), alternates: pageAlternates(locale, '/search'), robots: NOINDEX };
}

/** Whether this request may search now: per IP (or the shared bucket) and per signed-in account */
async function allowed(viewer: string | null): Promise<boolean> {
  const ip = ipKey(await headers());
  const over = await overLimit([
    ip ? limiters.searchIp.hit(ip) : limiters.searchUnknown.hit('ip:unknown'),
    ...(viewer ? [limiters.searchUser.hit(`pk:${viewer}`)] : []),
  ]);
  return over === null;
}

export default async function SearchPage({ params, searchParams }: SearchPageProps) {
  const { locale } = await params;
  const sp = await searchParams;
  const query = Array.from(first(sp.q).trim()).slice(0, MAX_QUERY_CHARS).join('');
  const page = Math.min(Math.max(1, Number.parseInt(first(sp.page), 10) || 1), SEARCH_MAX_PAGES);
  const t = await getTranslations('search');

  const head = (
    <div className="mb-5">
      <div className="flex items-center gap-2 mb-4">
        <SearchIcon size={22} className="text-primary" aria-hidden="true" />
        <h1 className="font-display text-2xl font-bold text-text-primary">{t('title')}</h1>
      </div>
      <SearchForm locale={locale} label={t('placeholder')} query={query} autoFocus={!query} />
    </div>
  );
  const frame = (body: React.ReactNode) => <div className="max-w-(--content-max-width) mx-auto px-4 py-6">{head}{body}</div>;

  if (!query) return frame(<p className="text-sm text-text-muted">{t('hint')}</p>);

  const viewerPubkey = await getSessionPubkey();
  if (!(await allowed(viewerPubkey))) return frame(<p role="alert" className="text-sm text-text-secondary" data-testid="search-limited">{t('limited')}</p>);

  const viewer = await viewerBlocks(viewerPubkey);
  const [people, tags, posts] = await Promise.all([
    page === 1 ? searchPeople(query, viewer) : Promise.resolve([]),
    page === 1 ? disabledHashtags(prisma).then((d) => searchHashtags(query, [...d])) : Promise.resolve([]),
    searchPosts(query, page, viewer),
  ]);
  const link = (p: number) => `/search?q=${encodeURIComponent(query)}${p > 1 ? `&page=${p}` : ''}`;

  return frame(
    <div className="flex flex-col gap-8">
      {page === 1 && (
        <>
          <section aria-labelledby="search-people-heading">
            <h2 id="search-people-heading" className="mb-2 text-sm font-semibold text-text-secondary">{t('people')}</h2>
            <SearchPeople people={people} />
          </section>
          <section aria-labelledby="search-tags-heading">
            <h2 id="search-tags-heading" className="mb-2 text-sm font-semibold text-text-secondary">{t('tags')}</h2>
            <SearchTags tags={tags} />
          </section>
        </>
      )}
      <section aria-labelledby="search-posts-heading">
        <h2 id="search-posts-heading" className="mb-2 text-sm font-semibold text-text-secondary">{t('posts')}</h2>
        <PostGrid posts={posts.posts} emptyMessage={t('noPosts')} />
        <nav className="mt-6 flex justify-between text-sm" aria-label={t('pages')}>
          {page > 1 ? <Link href={link(page - 1)} className="text-primary hover:underline">{t('previous')}</Link> : <span />}
          {posts.more && <Link href={link(page + 1)} className="text-primary hover:underline" data-testid="search-next">{t('next')}</Link>}
        </nav>
      </section>
    </div>,
  );
}
