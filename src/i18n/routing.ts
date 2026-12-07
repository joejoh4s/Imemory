import { defineRouting } from 'next-intl/routing';

export const routing = defineRouting({
  // Supported locales
  locales: ['en', 'zh-TW'],

  // Default locale (used when no locale prefix matches)
  defaultLocale: 'en',

  // Locale prefix strategy — always add the prefix
  localePrefix: 'always',

  // Locale detection from browser Accept-Language header
  localeDetection: true,

  // Public pages declare canonical and hreflang in their metadata. The middleware's Link
  // header would add a second set whose x-default is the unprefixed URL, which only redirects.
  alternateLinks: false,
});

export type Locale = (typeof routing.locales)[number];
