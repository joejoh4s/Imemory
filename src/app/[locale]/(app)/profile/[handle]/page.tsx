/**
 * Profile page (Server Component). Metadata, canonical (the `?tab=` views point to the profile
 * itself) and ProfilePage JSON-LD; profiles of pubkeys that are not platform users are noindex
 * and left out of the sitemap.
 *
 * Blocks: a signed-in viewer who blocks this account, or whom it blocks, gets the
 * header without the posts, reposts, likes and comments (BlockGate); lists leave out accounts
 * blocked either way, and a block's hidden interactions for everyone.
 *
 * Mentions in the bio link to the people's pages; the metadata and structured data use the bio's
 * plain text with keys, the same for everyone. The Tagged tab (`?tab=tagged`) lists the posts that
 * tag the account (getTaggedPosts).
 */
import type { Metadata } from 'next';
import { cache } from 'react';
import { notFound } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { readIndexDb } from '@/lib/read-index/db';
import { DEFAULT_OG_IMAGE, NOINDEX, localeUrl, ogLocales, pageAlternates, truncateText } from '@/lib/seo/site';
import { profileJsonLd, publicHttpUrl } from '@/lib/seo/json-ld';
import { JsonLd } from '@/components/seo/JsonLd';
import { getSessionPubkey } from '@/lib/auth/session';
import { getUserByPubkey, getUserByNpub } from '@/lib/db/queries/users';
import { getUserPosts, getUserLikedPosts, getUserRepostedPosts, getTaggedPosts } from '@/lib/db/queries/posts';
import { relationTo, viewerBlocks } from '@/lib/blocks/read-filter';
import { BlockGate, BlockProfileButton } from '@/components/block/BlockProfile';
import { pubkeyOfName } from '@/lib/names/nostr-json';
import { verifiedPubkeys } from '@/lib/names/verified';
import { looksLikeName, normalizeName } from '@/lib/names/rules';
import { SavedPosts } from '@/components/profile/SavedPosts';
import { Avatar } from '@/components/ui/Avatar/Avatar';
import { PostGrid } from '@/components/post/PostGrid/PostGrid';
import { Link } from '@/i18n/navigation';
import { ArrowLeft, BadgeCheck, Key, Link2, CalendarDays, Settings } from 'lucide-react';
import { FollowButton } from '@/components/ui/FollowButton/FollowButton';
import { ProfileTabs } from './ProfileTabs';
import { FollowersModal } from '@/components/profile/FollowersModal';
import { ProfileCommentThread } from '@/components/profile/ProfileCommentThread';
import { MuteProfileButton, MutedProfileGate } from '@/components/mute/MuteProfile';
import { MentionText } from '@/components/post/Caption/Caption';
import { plainTextOf } from '@/lib/mentions/rules';
import { mentionViewsOf } from '@/lib/mentions/views';

export const dynamic = 'force-dynamic';

interface ProfilePageProps {
  params: Promise<{ locale: string; handle: string }>;
  searchParams: Promise<{ tab?: string }>;
}

async function resolveUser(handle: string) {
  if (handle.startsWith('npub1')) return getUserByNpub(handle);
  if (/^[0-9a-f]{64}$/i.test(handle)) return getUserByPubkey(handle.toLowerCase());
  // A platform name: the same page, its canonical stays the npub (names change)
  if (looksLikeName(normalizeName(handle))) {
    const pubkey = await pubkeyOfName(handle);
    return pubkey ? getUserByPubkey(pubkey) : null;
  }
  return null;
}

// generateMetadata and the page share one lookup per request
const loadProfile = cache(async (handle: string) => {
  const user = await resolveUser(handle);
  if (!user) return null;
  const [platformUsers, verified] = await Promise.all([
    readIndexDb().platformUser.count({ where: { pubkey: user.pubkey } }),
    verifiedPubkeys([user]),
  ]);
  // The account asked to vanish (NIP-62) and has published nothing since
  const deleted = user.vanishedAt != null;
  return { user, indexable: platformUsers > 0 && !deleted, verified: verified.has(user.pubkey), deleted };
});

function profileNames(user: { pubkey: string; npub: string | null; name: string | null; displayName: string | null; nip05: string | null }) {
  const name = user.displayName || user.name || user.npub?.slice(0, 16) || user.pubkey.slice(0, 8);
  return { name, handle: user.nip05 || user.npub?.slice(0, 12) || user.pubkey.slice(0, 8), path: `/profile/${user.npub ?? user.pubkey}` };
}

export async function generateMetadata({ params }: ProfilePageProps): Promise<Metadata> {
  const { locale, handle } = await params;
  const t = await getTranslations({ locale, namespace: 'seo' });
  const data = await loadProfile(decodeURIComponent(handle));
  if (!data) return { title: t('notFound'), robots: NOINDEX };
  const { user, indexable } = data;
  const { name, handle: shownHandle, path } = profileNames(user);
  // Deleted by its owner (NIP-62): nothing of the profile in the metadata
  if (data.deleted) {
    const title = t('deletedProfileTitle');
    const description = t('deletedProfileDesc');
    return {
      title,
      description,
      alternates: pageAlternates(locale, path),
      robots: NOINDEX,
      openGraph: { ...ogLocales(locale), siteName: 'Imemory', type: 'profile', url: localeUrl(locale, path), title, description, images: [DEFAULT_OG_IMAGE] },
      twitter: { card: 'summary', title, description, images: [DEFAULT_OG_IMAGE.url] },
    };
  }
  const title = t('profileTitle', { name, handle: shownHandle });
  const description = user.bio ? truncateText(plainTextOf(user.bio, undefined), 160) : t('profileDesc', { name });
  const avatar = publicHttpUrl(user.avatarUrl);
  return {
    title,
    description,
    alternates: pageAlternates(locale, path),
    ...(indexable ? {} : { robots: NOINDEX }),
    openGraph: {
      ...ogLocales(locale),
      siteName: 'Imemory',
      type: 'profile',
      url: localeUrl(locale, path),
      title,
      description,
      ...(user.name ? { username: user.name } : {}),
      images: avatar ? [{ url: avatar, alt: name }] : [DEFAULT_OG_IMAGE],
    },
    twitter: { card: 'summary', title, description, images: [avatar ?? DEFAULT_OG_IMAGE.url] },
  };
}

export default async function ProfileHandlePage({ params, searchParams }: ProfilePageProps) {
  const { locale, handle } = await params;
  const { tab = 'posts' } = await searchParams;
  const t = await getTranslations();
  const format = await getFormatter();

  const data = await loadProfile(decodeURIComponent(handle));
  if (!data) notFound();
  const { user, verified } = data;

  const viewerPubkey = (await getSessionPubkey()) ?? undefined;
  const isSelf = viewerPubkey === user.pubkey;
  // Deleted by its owner (NIP-62): everyone sees only that, the key itself too (it starts again
  // with its next event)
  if (data.deleted) {
    return (
      <div className="max-w-(--content-max-width) mx-auto">
        <Link href="/feed" className="flex items-center gap-2 text-sm text-text-secondary no-underline hover:text-text-primary transition-colors duration-150 p-4">
          <ArrowLeft size={16} />
          {t('common.back')}
        </Link>
        <div className="bg-bg-card border-b border-border px-4 pb-4">
          <h1 className="text-lg font-semibold text-text-primary mb-1" data-testid="profile-deleted">{t('profile.accountDeleted')}</h1>
          <div className="flex items-center gap-1.5 text-xs text-text-muted font-mono">
            <Key size={11} aria-hidden="true" />
            <span>{user.npub ? `${user.npub.slice(0, 16)}…${user.npub.slice(-6)}` : `${user.pubkey.slice(0, 16)}…`}</span>
          </div>
        </div>
      </div>
    );
  }
  const blocks = await viewerBlocks(viewerPubkey);
  // The viewer and this account do not see each other: nothing of the content is read
  const relation = relationTo(blocks, user.pubkey);

  // Fetch data for the active tab (server-side). Bookmarks are the owner's encrypted NIP-51 list,
  // read in the browser (SavedPosts); comments in the browser too (ProfileCommentThread)
  const none = Promise.resolve({ posts: [], nextCursor: null });
  const [postsData, repostsData, likedData, taggedData] = relation ? [{ posts: [] }, { posts: [] }, { posts: [] }, { posts: [] }] : await Promise.all([
    tab === 'posts'     ? getUserPosts(user.pubkey, 18, undefined, viewerPubkey, blocks) : none,
    tab === 'reposts'   ? getUserRepostedPosts(user.pubkey, 18, undefined, blocks) : none,
    tab === 'liked'     ? getUserLikedPosts(user.pubkey, 18, undefined, blocks) : none,
    tab === 'tagged'    ? getTaggedPosts(user.pubkey, 18, undefined, blocks) : none,
  ]);

  const activePosts =
    tab === 'liked'      ? likedData.posts :
    tab === 'reposts'    ? repostsData.posts :
    tab === 'tagged'     ? taggedData.posts :
    postsData.posts;
  const { name: displayName, handle: shownHandle, path } = profileNames(user);
  // Mentions in the bio (kind 0 `about`: shown only, nobody is notified)
  const bioMentions = user.bio
    ? (await mentionViewsOf([{ id: 'bio', pubkey: user.pubkey, content: user.bio, createdAt: new Date() }], blocks)).get('bio')
    : undefined;
  const joinedDate = user.createdAt ? format.dateTime(new Date(user.createdAt), { month: 'long', year: 'numeric' }) : null;

  return (
    <div className="max-w-(--content-max-width) mx-auto">
      <JsonLd
        data={profileJsonLd({
          url: localeUrl(locale, path),
          name: displayName,
          alternateName: shownHandle,
          identifier: user.npub ?? user.pubkey,
          description: user.bio ? plainTextOf(user.bio, undefined) : undefined,
          image: user.avatarUrl,
          website: user.website,
          dateCreated: user.createdAt,
          followers: user._count.followers,
          posts: user._count.posts,
        })}
      />
      {/* Back navigation */}
      <Link href="/feed" className="flex items-center gap-2 text-sm text-text-secondary no-underline hover:text-text-primary transition-colors duration-150 p-4">
        <ArrowLeft size={16} />
        {t('common.back')}
      </Link>

      {/* ── Profile Header Card ── */}
      <div className="bg-bg-card border-b border-border px-4 pb-4">

        {/* Top row: avatar + actions */}
        <div className="flex items-end justify-between mb-4">
          <Avatar src={user.avatarUrl ?? undefined} alt={displayName} size="xl" />
          <div className="flex gap-2">
            {isSelf ? (
              <>
                <Link
                  href="/profile/edit"
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-full bg-transparent text-text-primary border border-border text-sm font-semibold no-underline transition-colors duration-150 hover:bg-bg-card-hover hover:border-border-hover"
                >
                  {t('profile.editProfile')}
                </Link>
                {/* The account's settings (on small screens the sidebar is hidden) */}
                <Link
                  href="/settings"
                  aria-label={t('nav.settings')}
                  title={t('nav.settings')}
                  data-testid="profile-settings-link"
                  className="inline-flex items-center justify-center size-9 rounded-full bg-transparent text-text-primary border border-border no-underline transition-colors duration-150 hover:bg-bg-card-hover hover:border-border-hover"
                >
                  <Settings size={16} aria-hidden="true" />
                </Link>
              </>
            ) : viewerPubkey && !relation ? (
              <FollowButton targetPubkey={user.pubkey} viewerPubkey={viewerPubkey} />
            ) : null}
            {!isSelf && viewerPubkey && <MuteProfileButton pubkey={user.pubkey} />}
            {!isSelf && viewerPubkey && <BlockProfileButton pubkey={user.pubkey} name={displayName} serverBlocking={relation === 'blocking'} />}
          </div>
        </div>

        {/* Identity */}
        <div className="mb-3">
          <h1 className="text-xl font-bold text-text-primary mb-1">{displayName}</h1>
          {/* Verified only for this platform's own names; other domains stay plain text */}
          {user.nip05 && (
            <span className="inline-flex items-center gap-1 text-sm text-text-secondary">
              <span data-testid="profile-nip05">{user.nip05}</span>
              {verified && (
                <span title={t('names.verifiedHint')} className="inline-flex" data-testid="nip05-verified">
                  <BadgeCheck size={14} className="text-primary" role="img" aria-label={t('names.verified')} />
                </span>
              )}
            </span>
          )}
          <div className="flex items-center gap-1.5 mt-1 text-xs text-text-muted font-mono">
            <Key size={11} aria-hidden="true" />
            <span>{user.npub ? `${user.npub.slice(0, 16)}…${user.npub.slice(-6)}` : `${user.pubkey.slice(0, 16)}…`}</span>
          </div>
        </div>

        {/* Bio */}
        {user.bio && (
          <p className="text-sm text-text-primary leading-relaxed mb-3 text-pretty wrap-break-word">
            <MentionText text={user.bio} mentions={bioMentions} />
          </p>
        )}

        {/* Meta links */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-4">
          {user.website && (
            <a href={user.website} className="flex items-center gap-1 text-sm text-primary no-underline hover:underline" target="_blank" rel="noopener noreferrer">
              <Link2 size={13} />
              {user.website.replace(/^https?:\/\//, '')}
            </a>
          )}
          {joinedDate && (
            <span className="flex items-center gap-1 text-sm text-text-muted">
              <CalendarDays size={13} />
              {t('profile.joined', { date: joinedDate })}
            </span>
          )}
        </div>

        {/* Stats */}
        <div className="flex gap-6">
          <div className="flex flex-col items-center">
            <strong className="text-base font-bold text-text-primary">{user._count.posts}</strong>
            <span className="text-xs text-text-muted">{t('profile.posts')}</span>
          </div>
          <FollowersModal
            pubkey={user.pubkey}
            followersCount={user._count.followers}
            followingCount={user._count.following}
          />
        </div>
      </div>

      {/* ── Tabs ── */}
      <ProfileTabs
        activeTab={tab as 'posts' | 'reposts' | 'liked' | 'comments' | 'tagged' | 'bookmarks'}
        isOwner={isSelf}
      />

      {/* ── Content ── (none when the viewer and this account block each other; covered when
          the viewer muted this account) */}
      <BlockGate pubkey={user.pubkey} name={displayName} relation={relation} kind="profile">
      <MutedProfileGate pubkey={user.pubkey}>
      {tab === 'bookmarks' ? (
        <SavedPosts ownerPubkey={user.pubkey} />
      ) : tab === 'comments' ? (
        <ProfileCommentThread
          pubkey={user.pubkey}
          viewerPubkey={viewerPubkey}
          displayName={displayName}
          avatarUrl={user.avatarUrl ?? undefined}
        />
      ) : (
        <PostGrid
          posts={activePosts}
          currentUserPubkey={viewerPubkey}
          emptyMessage={
            tab === 'liked'
              ? (isSelf ? t('profile.noLikesSelf') : t('profile.noLikesOther', { name: displayName }))
              : tab === 'reposts'
              ? (isSelf ? t('profile.noRepostsSelf') : t('profile.noRepostsOther', { name: displayName }))
              : tab === 'tagged'
              ? (isSelf ? t('profile.noTaggedSelf') : t('profile.noTaggedOther', { name: displayName }))
              : (isSelf ? t('profile.noPostsSelf') : t('profile.noPostsOther', { name: displayName }))
          }
        />
      )}
      </MutedProfileGate>
      </BlockGate>

    </div>
  );
}
