'use client';

/**
 * Providers — wraps all client-side context providers
 * 
 * Stack order (inner-most first):
 *   ThemeProvider → ReactQueryProvider → NextIntlClientProvider (in layout)
 */

import { ThemeProvider } from 'next-themes';
import { useEffect, type ReactNode } from 'react';
import { purgeLegacySecretKeys } from '@/lib/nostr/signer/legacy';

interface ProvidersProps {
  children: ReactNode;
  /** CSP nonce for the theme script (set by src/proxy.ts) */
  nonce?: string;
}

export function Providers({ children, nonce }: ProvidersProps) {
  // Older versions stored the user's secret key in plain text; delete it on start
  useEffect(() => {
    purgeLegacySecretKeys();
  }, []);

  return (
    <ThemeProvider
      nonce={nonce}
      // The theme script runs from the server HTML. When the browser renders the page itself (a
      // 404 from notFound() replaces the server HTML with an empty shell), a script React creates
      // never runs and React warns about it; as a data block it does neither. Hydration keeps the
      // server's attributes (the element suppresses the mismatch), and the provider applies the
      // theme in an effect either way.
      scriptProps={typeof window === 'undefined' ? undefined : { type: 'application/json' }}
      attribute="class"          // adds/removes .dark on <html>
      defaultTheme="dark"        // default to dark (photo-sharing apps look better dark)
      enableSystem               // respect prefers-color-scheme
      disableTransitionOnChange  // prevent flash during theme switch
    >
      {children}
    </ThemeProvider>
  );
}
