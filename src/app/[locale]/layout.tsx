import type { Metadata } from 'next';
import { Inter, Outfit } from 'next/font/google';
import { NextIntlClientProvider } from 'next-intl';
import { getMessages, getTranslations } from 'next-intl/server';
import { DEFAULT_OG_IMAGE, ogLocales, siteUrl } from '@/lib/seo/site';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { routing } from '@/i18n/routing';
import { ReactQueryProvider } from '@/components/providers/ReactQueryProvider';
import { Providers } from '@/components/providers/ThemeProvider';
import '@/app/globals.css';

// ── Google Fonts via next/font (no external @import needed in CSS) ────────────
const inter = Inter({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600', '700'],
  variable: '--font-inter',
  display: 'swap',
});

const outfit = Outfit({
  subsets: ['latin'],
  weight: ['400', '600', '700', '800'],
  variable: '--font-outfit',
  display: 'swap',
});

interface RootLayoutProps {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}

// Defaults for every page; public pages add canonical, hreflang and their own previews.
// Page titles get the " — Imemory" suffix from the template, so they never include it.
export async function generateMetadata({ params }: RootLayoutProps): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'seo' });
  return {
    title: {
      default: t('siteTitle'),
      template: '%s — Imemory',
    },
    description: t('siteDesc'),
    metadataBase: new URL(siteUrl()),
    openGraph: {
      ...ogLocales(locale),
      type: 'website',
      siteName: 'Imemory',
      images: [DEFAULT_OG_IMAGE],
    },
    twitter: {
      card: 'summary_large_image',
      site: '@imemory_app',
    },
    robots: {
      index: true,
      follow: true,
    },
  };
}

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export default async function RootLayout({ children, params }: RootLayoutProps) {
  // Validate locale
  const { locale } = await params;
  if (!routing.locales.includes(locale as (typeof routing.locales)[number])) {
    notFound();
  }

  // Load messages for this locale
  const messages = await getMessages();
  // CSP nonce from src/proxy.ts (reading it makes pages render per request,
  // which nonces require). next-themes puts it on its inline theme script.
  const nonce = (await headers()).get('x-nonce') ?? undefined;

  return (
    <html lang={locale} dir="ltr" className={`${inter.variable} ${outfit.variable}`} suppressHydrationWarning data-scroll-behavior="smooth">

      <head>
        <link rel="icon" href="/favicon.ico" sizes="any" />
      </head>
      <body>
        <Providers nonce={nonce}>
          <NextIntlClientProvider locale={locale} messages={messages}>
            <ReactQueryProvider>
              {children}
            </ReactQueryProvider>
          </NextIntlClientProvider>
        </Providers>
      </body>
    </html>
  );
}
