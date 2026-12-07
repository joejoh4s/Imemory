/**
 * /settings — the account's settings, apart from the profile (the profile page holds only the
 * profile). One page per section, each with its own address, so a link or a bookmark opens it
 * directly: the name, media servers, mutes, blocks, tags and mentions, relays. Not a public page:
 * noindex.
 */
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { getTranslations } from 'next-intl/server';
import { privatePageMetadata } from '@/lib/seo/private-layout';
import { SettingsNav } from '@/components/settings/SettingsNav';
import { SignedInOnly } from '@/components/settings/SignedInOnly';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('settings');
  return { ...privatePageMetadata, title: t('title') };
}

export default async function SettingsLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations('settings');
  return (
    <div className="mx-auto max-w-(--content-max-width) px-4 py-6">
      <div className="mx-auto max-w-140 rounded-xl border border-border bg-bg-card p-6">
        <h1 className="mb-4 font-display text-2xl font-bold text-text-primary">{t('title')}</h1>
        <SettingsNav />
        <SignedInOnly>{children}</SignedInOnly>
      </div>
    </div>
  );
}
