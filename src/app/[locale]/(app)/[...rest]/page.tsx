/**
 * Any other path under a locale: the app's localized 404 page (../not-found.tsx) instead of
 * Next.js's default one, which knows neither the language nor the app shell.
 */
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { NOINDEX } from '@/lib/seo/site';

interface UnknownPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({ params }: UnknownPageProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'errors' });
  return { title: t('notFound'), robots: NOINDEX };
}

export default function UnknownPage(): never {
  notFound();
}
