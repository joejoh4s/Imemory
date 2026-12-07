'use client';

/**
 * Settings are the signed-in user's own. The auth store is restored from localStorage only in the
 * browser, so nothing is rendered on the server and during hydration (the HTML matches); then the
 * section, or a sign-in link.
 */
import { useSyncExternalStore, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { useAuthStore } from '@/stores/authStore';

const subscribeNoop = () => () => {};

export function SignedInOnly({ children }: { children: ReactNode }) {
  const t = useTranslations('settings');
  const pubkey = useAuthStore((s) => s.pubkey);
  const hydrated = useSyncExternalStore(subscribeNoop, () => true, () => false);
  if (!hydrated) return null;
  if (!pubkey) {
    return (
      <p data-testid="settings-sign-in" className="text-sm text-text-secondary">
        {t('signInRequired')}{' '}
        <Link href="/login" className="text-primary underline">
          {t('signIn')}
        </Link>
      </p>
    );
  }
  return children;
}
