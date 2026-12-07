'use client';

import { useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { SignerError } from '@/lib/nostr/signer/core';
import { useUIStore } from '@/stores/uiStore';

/**
 * Show a translated toast for a SignerError (rejected, timeout, ...).
 * Returns false for other errors so the caller can show its own message.
 */
export function useSignerErrorToast(): (err: unknown) => boolean {
  const t = useTranslations('signer.errors');
  const addToast = useUIStore((s) => s.addToast);
  return useCallback(
    (err: unknown) => {
      if (!(err instanceof SignerError)) return false;
      addToast(t(err.code), 'error', 6000);
      return true;
    },
    [t, addToast],
  );
}
