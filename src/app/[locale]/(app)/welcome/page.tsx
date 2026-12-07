/**
 * /{locale}/welcome — the first sign-in walkthrough. The login page opens
 * it after the session that registered the key as a platform user; it is not linked anywhere else
 * (every step is also in Settings and Edit profile). Not a public page: noindex.
 *
 * The popular hashtags for the follow step are read here on the server (hashtag_stats, without
 * disabled tags); everything about the account is read in the browser from the relays.
 */
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { prisma } from '@/lib/db/prisma';
import { disabledHashtags } from '@/lib/hashtags/disabled';
import { popularTags, type PopularTag } from '@/lib/db/queries/onboarding';
import { privatePageMetadata } from '@/lib/seo/private-layout';
import { SignedInOnly } from '@/components/settings/SignedInOnly';
import { Welcome } from '@/components/onboarding/Welcome';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('welcome');
  return { ...privatePageMetadata, title: t('title') };
}

export default async function WelcomePage() {
  const t = await getTranslations('welcome');
  let tags: PopularTag[] = [];
  try {
    tags = await popularTags([...(await disabledHashtags(prisma))]);
  } catch (err) {
    // The other steps work without it; the follow step says there are no tags
    console.error('[welcome] popular tags:', err);
  }
  return (
    <div className="mx-auto max-w-(--content-max-width) px-4 py-6">
      <div className="mx-auto max-w-140 rounded-xl border border-border bg-bg-card p-6">
        <h1 className="mb-4 font-display text-2xl font-bold text-text-primary">{t('title')}</h1>
        <SignedInOnly>
          <Welcome tags={tags} />
        </SignedInOnly>
      </div>
    </div>
  );
}
