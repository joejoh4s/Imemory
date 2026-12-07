import { hasLocale } from 'next-intl';
import { getRequestConfig } from 'next-intl/server';
import * as rootParams from 'next/root-params';
import { routing } from './routing';

export default getRequestConfig(async ({ locale: override }) => {
  // An explicit locale (e.g. getTranslations({ locale })) wins. Otherwise read the
  // [locale] root segment; next/root-params is not available in Route Handlers or
  // Server Actions, so those callers must pass the locale explicitly.
  const requested = override ?? (await rootParams.locale());

  // Ensure the locale is valid; fall back to default
  const locale = hasLocale(routing.locales, requested) ? requested : routing.defaultLocale;

  const messages = (await import(`../../messages/${locale}.json`)).default;

  return { locale, messages };
});
