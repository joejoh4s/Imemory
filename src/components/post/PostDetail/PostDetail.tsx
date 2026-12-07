/**
 * The post on its own page, rendered on the server: author, caption and images are in the
 * HTML. Only the menu, the action bar and the image viewer are client components. The caption's
 * mentions and the people the post tags without naming them are links in the HTML too.
 */
import { Fragment } from 'react';
import { getFormatter, getTranslations } from 'next-intl/server';
import { Trash2 } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar/Avatar';
import { Link } from '@/i18n/navigation';
import { PostActions } from '@/components/post/PostActions/PostActions';
import { PostAuthorMenu } from '@/components/post/PostAuthorMenu/PostAuthorMenu';
import { ContentWarningCover } from '@/components/post/ContentWarningCover/ContentWarningCover';
import { PostGallery } from './PostGallery';
import { Caption, Mention } from '@/components/post/Caption/Caption';
import type { NostrImagePost } from '@/types/nostr';

function shortNpub(npub?: string | null): string {
  if (!npub) return 'anon';
  if (npub.length <= 16) return npub;
  return `${npub.slice(0, 12)}…${npub.slice(-4)}`;
}

/** The name shown for a post's author */
export function postAuthorName(post: NostrImagePost): string {
  return post.author?.displayName || post.author?.name || shortNpub(post.author?.npub ?? post.npub);
}

export async function PostDetail({ post, locale, heading }: { post: NostrImagePost; locale: string; heading: string }) {
  const t = await getTranslations({ locale, namespace: 'postPage' });
  const format = await getFormatter({ locale });
  const authorNpub = post.author?.npub ?? post.npub ?? null;
  const authorName = postAuthorName(post);
  const profileHref = `/profile/${authorNpub ?? post.pubkey}`;
  const createdAt = new Date(post.createdAt);
  const images = post.images
    .filter((img) => img.url)
    .map((img, i) => ({
      url: img.url,
      alt: img.alt?.trim() || t('imageAlt', { n: i + 1, name: authorName }),
      width: img.width,
      height: img.height,
      people: img.people,
    }));

  return (
    <article className="bg-bg-card border border-border rounded-xl px-5 py-4">
      <h1 className="sr-only">{heading}</h1>
      <header className="flex items-start gap-3 mb-3">
        <Link href={profileHref} className="shrink-0 rounded-full transition-opacity duration-150 hover:opacity-85" aria-label={authorName}>
          <Avatar src={post.author?.avatarUrl} alt={authorName} size="sm" />
        </Link>
        <div className="flex-1 min-w-0">
          <Link
            href={profileHref}
            className="text-sm font-semibold text-text-primary truncate block no-underline transition-colors duration-150 hover:text-primary"
            rel="author"
          >
            {authorName}
          </Link>
          <span className="text-xs text-text-muted truncate block">{shortNpub(authorNpub)}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <time
            dateTime={createdAt.toISOString()}
            className="text-xs text-text-muted whitespace-nowrap"
            title={t('publishedOn', { date: format.dateTime(createdAt, { dateStyle: 'long' }) })}
          >
            {format.dateTime(createdAt, { dateStyle: 'medium' })}
          </time>
          {/* More options — only the author sees it; after a deletion the page shows the placeholder */}
          <PostAuthorMenu post={post} />
        </div>
      </header>

      {post.content && (
        <p className="text-base text-text-primary leading-relaxed mb-3 whitespace-pre-wrap wrap-break-word text-pretty">
          <Caption text={post.content} tags={post.hashtags} mentions={post.mentions} />
        </p>
      )}

      {/* A NIP-36 content-warning keeps the images out of the page until the viewer asks */}
      <ContentWarningCover reason={post.contentWarning} className="mb-3">
        <PostGallery images={images} viewLabels={images.map((_, i) => t('viewImage', { n: i + 1 }))} postId={post.id} mentions={post.mentions} />
      </ContentWarningCover>

      {/* The people tagged without being named in the caption */}
      {post.tagged && post.tagged.length > 0 && (
        <p className="text-sm text-text-secondary mb-3 wrap-break-word" data-testid="post-tagged">
          {t('taggedWith')}{' '}
          {post.tagged.map((pubkey, i) => (
            <Fragment key={pubkey}>
              {i > 0 && t('listSeparator')}
              <Mention pubkey={pubkey} views={post.mentions} />
            </Fragment>
          ))}
        </p>
      )}

      <PostActions post={post} />
    </article>
  );
}

/** A deleted post's place: no images, no caption, no author content; `removed` = by the platform */
/** A deleted post's placeholder */
export async function DeletedPost({ locale }: { locale: string }) {
  const t = await getTranslations({ locale, namespace: 'postPage' });
  return (
    <div className="flex items-center gap-3 rounded-xl border border-dashed border-border bg-surface/40 px-5 py-6 text-text-muted" role="note" data-testid="post-deleted">
      <Trash2 size={18} className="shrink-0 opacity-70" aria-hidden="true" />
      <h1 className="text-sm font-medium">{t('deletedByAuthor')}</h1>
    </div>
  );
}
