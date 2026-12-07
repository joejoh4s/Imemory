/**
 * Explore (Server Component): the newest indexable posts (platform users, no content warning,
 * not deleted) rendered on the server, with metadata and CollectionPage JSON-LD. A signed-in
 * viewer does not get posts of accounts blocked either way.
 */
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { getExploreTimeline } from '@/lib/db/queries/timeline';
import { getSessionPubkey } from '@/lib/auth/session';
import { viewerBlocks } from '@/lib/blocks/read-filter';
import { localeUrl, ogLocales, pageAlternates } from '@/lib/seo/site';
import { collectionJsonLd } from '@/lib/seo/json-ld';
import { JsonLd } from '@/components/seo/JsonLd';
import { PostGrid } from '@/components/post/PostGrid/PostGrid';
import { ExploreRelayDiscover } from './ExploreRelayDiscover';
import { Compass } from 'lucide-react';
import { SearchForm } from '@/components/search/SearchForm';

export const dynamic = 'force-dynamic';

interface ExplorePageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({ params }: ExplorePageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'seo' });
  const title = t('exploreTitle');
  const description = t('exploreDesc');
  return {
    title,
    description,
    alternates: pageAlternates(locale, '/explore'),
    openGraph: { ...ogLocales(locale), siteName: 'Imemory', type: 'website', url: localeUrl(locale, '/explore'), title, description },
  };
}

export default async function ExplorePage({ params }: ExplorePageProps) {
  const { locale } = await params;
  const t = await getTranslations();

  const viewer = await viewerBlocks(await getSessionPubkey());
  const { posts } = await getExploreTimeline(54, undefined, { indexableOnly: true, viewer });
  const existingIds = posts.map((p) => p.id);

  return (
    <div className="max-w-(--content-max-width) mx-auto px-4 py-6">
      <JsonLd
        data={collectionJsonLd({
          url: localeUrl(locale, '/explore'),
          name: t('seo.exploreTitle'),
          description: t('seo.exploreDesc'),
          items: posts.map((p) => localeUrl(locale, `/post/${p.id}`)),
        })}
      />
      {/* Header */}
      <div className="mb-5">
        <div className="flex items-center gap-2 mb-4">
          <Compass size={22} className="text-primary" aria-hidden="true" />
          <h1 className="font-display text-2xl font-bold text-text-primary text-balance">{t('explore.title')}</h1>
        </div>

        {/* Search: a GET form to /search */}
        <SearchForm locale={locale} label={t('explore.search')} />
      </div>

      {/* Instagram-style grid — SSR posts from DB */}
      <PostGrid posts={posts} emptyMessage={t('explore.empty')} />

      {/* Live relay posts not yet indexed in DB */}
      <ExploreRelayDiscover existingIds={existingIds} />
    </div>
  );
}
