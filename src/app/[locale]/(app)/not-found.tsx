/**
 * The 404 page inside the app shell, in the reader's language: a post or profile that does not
 * exist (`notFound()` in their pages) and any other unknown path under a locale ([...rest]).
 * Next.js answers 404 and adds `noindex` itself.
 */
import { getTranslations } from 'next-intl/server';
import { SearchX } from 'lucide-react';
import { Link } from '@/i18n/navigation';

export default async function NotFound() {
  const t = await getTranslations('errors');
  return (
    <div className="max-w-(--content-max-width) mx-auto px-4 py-16" data-testid="not-found">
      <div className="mx-auto flex max-w-md flex-col items-center gap-4 text-center">
        <SearchX size={40} className="text-text-muted" aria-hidden="true" />
        <h1 className="font-display text-2xl font-bold text-balance text-text-primary">{t('notFound')}</h1>
        <p className="text-sm text-pretty text-text-secondary">{t('notFoundDesc')}</p>
        <Link
          href="/explore"
          className="mt-2 rounded-full bg-primary px-5 py-2 text-sm font-semibold text-white transition-opacity duration-150 hover:no-underline hover:opacity-90"
        >
          {t('notFoundAction')}
        </Link>
      </div>
    </div>
  );
}
