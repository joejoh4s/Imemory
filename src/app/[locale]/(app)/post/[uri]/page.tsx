/**
 * Post page (Server Component). The HTML carries the post, its images and its comments, with
 * metadata (canonical, hreflang, OpenGraph, Twitter card) and JSON-LD. Data: the read index, then
 * the platform relay; neither → 404.
 *
 * Index scope: a deleted post is a placeholder (HTTP 200, noindex, no original image or text, the
 * other users' comments stay but the thread is read-only); posts by other pubkeys, posts with a
 * content-warning and posts not in the index are noindex. A content-warning post never puts its
 * image into previews or structured data.
 *
 * Blocks: a signed-in viewer who blocks the author, or whom the author blocks, gets neither the
 * post nor its comments (BlockGate); the thread leaves out comments a block hides. The metadata
 * stays the same for everyone.
 *
 * Mentions: the caption shows them as links; the title, the description and the structured data
 * use the caption's plain text, the same for everyone. A signed-in viewer gets the views again for
 * themself.
 */
import type { Metadata } from 'next';
import { cache } from 'react';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ArrowLeft } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { getSessionPubkey } from '@/lib/auth/session';
import { loadPostPage } from '@/lib/db/queries/post-page';
import { getViewerPostFlags } from '@/lib/db/queries/posts';
import { getPostComments } from '@/lib/db/queries/comments';
import { DEFAULT_OG_IMAGE, NOINDEX, localeUrl, ogLocales, pageAlternates, truncateText } from '@/lib/seo/site';
import { postJsonLd, publicHttpUrl } from '@/lib/seo/json-ld';
import { JsonLd } from '@/components/seo/JsonLd';
import { DeletedPost, PostDetail, postAuthorName } from '@/components/post/PostDetail/PostDetail';
import { CommentSection } from '@/components/post/CommentSection/CommentSection';
import { BlockGate } from '@/components/block/BlockProfile';
import { relationTo, viewerBlocks } from '@/lib/blocks/read-filter';
import { plainTextOf } from '@/lib/mentions/rules';
import { mentionViewsOf } from '@/lib/mentions/views';
import type { NostrImagePost } from '@/types/nostr';

export const dynamic = 'force-dynamic';

interface PostPageProps {
  params: Promise<{ locale: string; uri: string }>;
}

// generateMetadata and the page share one lookup per request
const loadPost = cache((id: string) => loadPostPage(id));

const TITLE_CAPTION_CHARS = 60;
const DESCRIPTION_CHARS = 160;

async function postTexts(locale: string, post: NostrImagePost) {
  const t = await getTranslations({ locale, namespace: 'seo' });
  const name = postAuthorName(post);
  // Mentions as their names (or short npubs), never the raw nostr:npub1… references
  const caption = plainTextOf(post.content, post.mentions).trim();
  return {
    name,
    title: caption ? t('postTitle', { name, caption: truncateText(caption, TITLE_CAPTION_CHARS) }) : t('postTitleNoCaption', { name }),
    description: caption ? truncateText(caption, DESCRIPTION_CHARS) : t('postDescNoCaption', { name }),
  };
}

function profilePath(post: NostrImagePost): string {
  return `/profile/${post.author?.npub ?? post.npub ?? post.pubkey}`;
}

export async function generateMetadata({ params }: PostPageProps): Promise<Metadata> {
  const { locale, uri } = await params;
  const data = await loadPost(decodeURIComponent(uri));
  if (!data) {
    const t = await getTranslations({ locale, namespace: 'seo' });
    return { title: t('notFound'), robots: NOINDEX };
  }
  const { post, indexable } = data;
  const path = `/post/${post.id}`;
  const og = { ...ogLocales(locale), siteName: 'Imemory', url: localeUrl(locale, path) };

  if (post.deletedAt) {
    const t = await getTranslations({ locale, namespace: 'seo' });
    const title = t('deletedPostTitle');
    const description = t('deletedPostDesc');
    return {
      title,
      description,
      alternates: pageAlternates(locale, path),
      robots: NOINDEX,
      openGraph: { ...og, type: 'website', title, description, images: [DEFAULT_OG_IMAGE] },
      twitter: { card: 'summary', title, description, images: [DEFAULT_OG_IMAGE.url] },
    };
  }

  const { title, description } = await postTexts(locale, post);
  // A content-warning post never shows its image in a link preview
  const first = post.contentWarning === null || post.contentWarning === undefined
    ? post.images.find((img) => publicHttpUrl(img.url))
    : undefined;
  const image = first
    ? { url: publicHttpUrl(first.url)!, ...(first.width && first.height ? { width: first.width, height: first.height } : {}), alt: first.alt || title }
    : DEFAULT_OG_IMAGE;

  return {
    title,
    description,
    alternates: pageAlternates(locale, path),
    ...(indexable ? {} : { robots: NOINDEX }),
    openGraph: {
      ...og,
      type: 'article',
      title,
      description,
      publishedTime: new Date(post.createdAt).toISOString(),
      authors: [localeUrl(locale, profilePath(post))],
      images: [image],
    },
    twitter: { card: 'summary_large_image', title, description, images: [{ url: image.url, alt: image.alt }] },
  };
}

export default async function PostPage({ params }: PostPageProps) {
  const { locale, uri } = await params;
  const data = await loadPost(decodeURIComponent(uri));
  if (!data) notFound();
  const { post, indexed } = data;
  const t = await getTranslations({ locale });

  const deleted = Boolean(post.deletedAt);
  const viewerPubkey = await getSessionPubkey();
  const blocks = await viewerBlocks(viewerPubkey);
  // The viewer and the author do not see each other: neither the post nor its thread
  const relation = deleted ? null : relationTo(blocks, post.pubkey);
  const [comments, flags] = await Promise.all([
    indexed && !relation ? getPostComments(post.id, blocks) : Promise.resolve([]),
    indexed && !deleted && !relation ? getViewerPostFlags(post.id, viewerPubkey ?? undefined) : Promise.resolve(null),
  ]);
  // How mentions show to this viewer
  const viewerMentions = !deleted && blocks.viewer && Object.keys(post.mentions ?? {}).length > 0
    ? (await mentionViewsOf([{ id: post.id, pubkey: post.pubkey, content: post.content, createdAt: new Date(post.createdAt), tagged: post.tagged }], blocks)).get(post.id)
    : undefined;
  const viewerPost = { ...post, ...(flags ?? {}), ...(viewerMentions ? { mentions: viewerMentions } : {}) };
  const texts = deleted ? null : await postTexts(locale, post);
  const hasContentWarning = post.contentWarning !== null && post.contentWarning !== undefined;

  return (
    <div className="max-w-(--content-max-width) mx-auto px-0 sm:px-4 py-4">
      <Link
        href="/feed"
        className="flex items-center gap-2 px-4 py-2 mb-2 text-sm text-text-secondary no-underline hover:text-text-primary transition-colors duration-150 w-fit"
      >
        <ArrowLeft size={14} aria-hidden="true" />
        {t('common.back')}
      </Link>

      {!indexed && (
        <div className="mx-4 mb-3 px-3 py-2 bg-[rgba(108,99,255,0.08)] border border-[rgba(108,99,255,0.15)] rounded-md text-xs text-text-muted" role="note">
          {t('postPage.relayNotice')}
        </div>
      )}

      <BlockGate pubkey={post.pubkey} name={texts?.name ?? ''} relation={relation} kind="post">
      <div className="mb-4">
        {deleted || !texts ? (
          <DeletedPost locale={locale} />
        ) : (
          <>
            <PostDetail post={viewerPost} locale={locale} heading={texts.title} />
            <JsonLd
              data={postJsonLd({
                url: localeUrl(locale, `/post/${post.id}`),
                caption: plainTextOf(post.content, post.mentions),
                headline: texts.title,
                datePublished: new Date(post.createdAt),
                author: { name: texts.name, url: localeUrl(locale, profilePath(post)), identifier: post.author?.npub ?? post.npub },
                // The image of a content-warning post stays out of structured data
                images: hasContentWarning ? [] : post.images,
                likes: post.likesCount,
                comments: post.commentsCount,
                reposts: post.repostsCount,
              })}
            />
          </>
        )}
      </div>

      {/* Comments: in the HTML; read-only when the post was deleted or is not indexed yet */}
      <CommentSection
        postId={post.id}
        postPubkey={post.pubkey}
        initialComments={comments}
        readOnly={deleted ? 'deleted' : !indexed ? 'relay' : null}
      />
      </BlockGate>
    </div>
  );
}
