'use client';

/**
 * Mute or unmute one item from a menu or a button, with the toasts. The caller
 * says which (the label the user clicked); the list is loaded first when it is not yet, and an
 * item already in that state is left as it is, so a label shown before the list was loaded never
 * does the opposite.
 */
import { useCallback, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { useUIStore } from '@/stores/uiStore';
import { muteKey, muteMessageKey, useMuteStore, type MuteItemName } from '@/stores/muteStore';
import { listErrorCode, type ListErrorCode } from '@/stores/own-list-store';
import { useSignerErrorToast } from '@/hooks/useSignerErrorToast';
import { SignerError } from '@/lib/nostr/signer/core';

/** The toast after a change: what it does, and that the other person is not told */
const DONE: Record<MuteItemName, [string, string]> = {
  p: ['mutes.mutedAccount', 'mutes.unmutedAccount'],
  e: ['mutes.mutedThread', 'mutes.unmutedThread'],
  t: ['mutes.mutedHashtag', 'mutes.unmutedHashtag'],
  word: ['mutes.mutedWord', 'mutes.unmutedWord'],
};

export function useIsMuted(viewer: string | null, name: MuteItemName, value: string): boolean {
  return useMuteStore((s) => s.pubkey === viewer && s.status === 'ready' && s.view.entries.some((e) => e.name === name && e.value === value));
}

export function useMuteBusy(name: MuteItemName, value: string): boolean {
  return useMuteStore((s) => s.pending.includes(muteKey(name, value)));
}

/** `setMuted(name, value, muted)`: mute or unmute it. Resolves to whether it is muted now (null: it failed). */
export function useMuteAction(viewer: string | null) {
  const t = useTranslations();
  const addToast = useUIStore((s) => s.addToast);
  const signerToast = useSignerErrorToast();
  const busy = useRef(false);

  const show = useCallback(
    (code: ListErrorCode, saving: boolean) => {
      const key = muteMessageKey(code, saving);
      if (key.startsWith('signer.')) return void signerToast(new SignerError(code as SignerError['code']));
      addToast(t(key), 'error', 6000);
    },
    [addToast, signerToast, t],
  );

  const setMuted = useCallback(
    async (name: MuteItemName, value: string, mute: boolean): Promise<boolean | null> => {
      if (!viewer || busy.current) return null;
      busy.current = true;
      try {
        const store = useMuteStore.getState();
        if (store.pubkey !== viewer || store.status !== 'ready') {
          await store.load(viewer, true);
          const s = useMuteStore.getState();
          if (s.status !== 'ready') {
            show(s.error ?? 'failed', false);
            return null;
          }
        }
        const s = useMuteStore.getState();
        const muted = s.view.entries.some((e) => e.name === name && e.value === value);
        if (muted && !mute) await s.unmute(viewer, name, value);
        else if (!muted && mute) await s.mute(viewer, name, value);
        addToast(t(DONE[name][mute ? 0 : 1]), 'success');
        return mute;
      } catch (err) {
        show(listErrorCode(err), true);
        return null;
      } finally {
        busy.current = false;
      }
    },
    [viewer, show, addToast, t],
  );

  return { setMuted };
}
