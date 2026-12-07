/**
 * A hashtag's page (Server Component): the newest posts Explore would show that carry the tag,
 * rendered on the server with metadata,
 * canonical, hreflang and CollectionPage JSON-LD; older pages are real links (`?after=<post id>`).
 *
 * - The path takes the tag as NIP-24 stores it; any other spelling of
 *   the same tag (upper case, full width, a leading #) answers 308 to it, and one that is not a
 *   hashtag answers 404.
 * - The page is indexed only when the tag has enough indexable posts and only its
 *   first page; the rest are noindex, follow.
 * - A signed-in viewer does not get posts of accounts blocked either way; mutes hide in the
 *   browser (PostGrid).
 */
import type { Metadata } from 'next';
import { cache } from 'react';
import { notFound, permanentRedirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Hash } from 'lucide-react';
import { getSessionPubkey } from '@/lib/auth/session';
import { viewerBlocks } from '@/lib/blocks/read-filter';
import { getHashtagPosts, isHashtagIndexable } from '@/lib/db/queries/hashtags';
import { hashtagOf, hashtagPath } from '@/lib/hashtags/rules';
import { NOINDEX, localeUrl, ogLocales, pageAlternates } from '@/lib/seo/site';
import { collectionJsonLd } from '@/lib/seo/json-ld';
import { JsonLd } from '@/components/seo/JsonLd';
import { PostGrid } from '@/components/post/PostGrid/PostGrid';
import { Link } from '@/i18n/navigation';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 24;
const EVENT_ID = /^[0-9a-f]{64}$/;

interface TagPageProps {
  params: Promise<{ locale: string; tag: string }>;
  searchParams: Promise<{ after?: string | string[] }>;
}

/** The path segment as written (decoded when the router left it encoded; a tag never holds `%`) */
function segmentOf(raw: string): string {
  if (!raw.includes('%')) return raw;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * The tag of the path, or 404 when it is not a hashtag. Another spelling of a tag answers 308
 * to its own, before anything is read.
 */
const resolveTag = cache(async (raw: string, locale: string, after: string | undefined): Promise<string> => {
  const written = segmentOf(raw);
  const tag = hashtagOf(written);
  if (!tag) notFound();
  // redirect() and notFound() throw: never inside try/catch
  if (tag !== written) permanentRedirect(`/${locale}${hashtagPath(tag)}${after ? `?after=${after}` : ''}`);
  return tag;
});

function afterOf(v: string | string[] | undefined): string | undefined {
  const s = Array.isArray(v) ? v[0] : v;
  return s && EVENT_ID.test(s) ? s : undefined;
}

export async function generateMetadata({ params, searchParams }: TagPageProps): Promise<Metadata> {
  const { locale, tag: raw } = await params;
  const after = afterOf((await searchParams).after);
  const tag = await resolveTag(raw, locale, after);
  const t = await getTranslations({ locale, namespace: 'seo' });
  const title = t('tagTitle', { tag });
  const description = t('tagDesc', { tag });
  const path = hashtagPath(tag);
  const indexable = !after && (await isHashtagIndexable(tag));
  return {
    title,
    description,
    alternates: pageAlternates(locale, path),
    openGraph: { ...ogLocales(locale), siteName: 'Imemory', type: 'website', url: localeUrl(locale, path), title, description },
    ...(indexable ? {} : { robots: NOINDEX }),
  };
}

export default async function TagPage({ params, searchParams }: TagPageProps) {
  const { locale, tag: raw } = await params;
  const after = afterOf((await searchParams).after);
  const tag = await resolveTag(raw, locale, after);

  const t = await getTranslations();
  const viewer = await viewerBlocks(await getSessionPubkey());
  const { posts, nextCursor } = await getHashtagPosts(tag, PAGE_SIZE, after, viewer);
  const path = hashtagPath(tag);

  return (
    <div className="max-w-(--content-max-width) mx-auto px-4 py-6">
      <JsonLd
        data={collectionJsonLd({
          url: localeUrl(locale, path),
          name: t('seo.tagTitle', { tag }),
          description: t('seo.tagDesc', { tag }),
          items: posts.map((p) => localeUrl(locale, `/post/${p.id}`)),
        })}
      />
      <div className="mb-5 flex items-center gap-2">
        <Hash size={22} className="text-primary shrink-0" aria-hidden="true" />
        <h1 className="font-display text-2xl font-bold text-text-primary wrap-break-word" data-testid="tag-heading">{tag}</h1>
      </div>

      <PostGrid posts={posts} emptyMessage={t('tags.empty')} />

      <nav className="mt-6 flex justify-between text-sm" aria-label={t('tags.pages')}>
        {after ? <Link href={path} className="text-primary hover:underline">{t('tags.newest')}</Link> : <span />}
        {nextCursor && (
          <Link href={`${path}?after=${nextCursor}`} className="text-primary hover:underline" data-testid="tag-older">{t('tags.older')}</Link>
        )}
      </nav>
    </div>
  );
}
