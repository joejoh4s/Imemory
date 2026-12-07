'use client';

/**
 * Nostr auth store (Zustand v5)
 *
 * The app never holds the user's secret key.
 * Sign-in methods:
 *   1. NIP-07 browser extension (Alby, nos2x, ...)
 *   2. NIP-46 remote signer: a pasted bunker:// string, or a nostrconnect://
 *      QR code the signer scans
 * After connecting, a NIP-98 event is exchanged for a server-signed session.
 */

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { pubkeyToNpub } from '@/lib/nostr/keys';
import { deleteAllDrafts } from '@/lib/drafts/draft-store';
import { useBookmarkStore } from './bookmarkStore';
import { useBlockStore } from './blockStore';
import { useRemovedTagStore } from './removedTagStore';
import { useMuteStore } from './muteStore';
import {
  activateSigner,
  connectBunker,
  disconnectSigner,
  getNip07Pubkey,
  hasNip07Extension,
  nip46Options,
  Nip07Signer,
  SignerError,
  startNostrConnect,
  storedSigner,
  type NostrSigner,
  type SignerErrorCode,
} from '@/lib/nostr/signer';
import type { Nip46Connection } from '@/lib/nostr/signer/nip46';
import { createSession } from '@/lib/auth/nip98-client';

export type AuthMethod = 'nip07' | 'nip46';

/** `error` value when the server refused the NIP-98 session exchange */
export const SESSION_FAILED_ERROR = 'session_failed';

/** Error codes the login page translates (`signer.errors.<code>`) */
export type AuthErrorCode = SignerErrorCode | typeof SESSION_FAILED_ERROR;

export interface NostrConnectLogin {
  uri: string;
  /** Resolves true once the signer connected and the session exists */
  done: Promise<boolean>;
  cancel(): void;
}

export interface AuthState {
  // Identity
  pubkey: string | null;    // hex
  npub: string | null;      // bech32
  method: AuthMethod | null;

  // Derived from DB / relay
  displayName: string | null;
  avatarUrl: string | null;
  nip05: string | null;

  // Status
  isAuthenticated: boolean;
  isLoading: boolean;
  error: AuthErrorCode | null;
  /** The last session created was this key's first on the platform (the walkthrough); not persisted */
  firstSession: boolean;

  // Actions
  loginWithNip07: () => Promise<boolean>;
  loginWithBunker: (input: string) => Promise<boolean>;
  startNostrConnectLogin: () => NostrConnectLogin;
  /** Sign NIP-98 and exchange it for a server-signed session cookie */
  establishSession: () => Promise<boolean>;
  /**
   * Sign out when the stored identity has no matching signer connection
   * (older versions, cleared storage). Returns false when it signed out.
   */
  checkSigner: () => boolean;
  logout: () => void;
  updateProfile: (data: Partial<Pick<AuthState, 'displayName' | 'avatarUrl' | 'nip05'>>) => void;
  clearError: () => void;
}

const errorCode = (err: unknown): AuthErrorCode => {
  if (err instanceof SignerError) return err.code;
  return SESSION_FAILED_ERROR;
};

const signedOut = {
  pubkey: null,
  npub: null,
  method: null,
  displayName: null,
  avatarUrl: null,
  nip05: null,
  isAuthenticated: false,
} as const;

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => {
      /** Remember the connected signer, then create the session */
      const finishLogin = async (signer: NostrSigner, pubkey: string, connection?: Nip46Connection) => {
        await activateSigner(signer, pubkey, connection);
        return get().establishSession();
      };

      const fail = (err: unknown) => {
        set({ isLoading: false, error: errorCode(err) });
        return false;
      };

      return {
        ...signedOut,
        isLoading: false,
        error: null,
        firstSession: false,

        // ── NIP-07 extension ──────────────────────────────────────────────────
        loginWithNip07: async () => {
          if (!hasNip07Extension()) return fail(new SignerError('unavailable'));
          set({ isLoading: true, error: null });
          try {
            const pubkey = await getNip07Pubkey();
            return await finishLogin(new Nip07Signer(pubkey), pubkey);
          } catch (err) {
            return fail(err);
          }
        },

        // ── NIP-46: pasted bunker:// ──────────────────────────────────────────
        loginWithBunker: async (input: string) => {
          set({ isLoading: true, error: null });
          try {
            const { signer, pubkey, connection } = await connectBunker(input, nip46Options);
            return await finishLogin(signer, pubkey, connection);
          } catch (err) {
            return fail(err);
          }
        },

        // ── NIP-46: nostrconnect:// QR code ───────────────────────────────────
        startNostrConnectLogin: () => {
          set({ error: null });
          const attempt = startNostrConnect(nip46Options);
          const done = attempt.result.then(
            ({ signer, pubkey, connection }) => {
              set({ isLoading: true });
              return finishLogin(signer, pubkey, connection);
            },
            (err: unknown) => (err instanceof SignerError && err.code === 'cancelled' ? false : fail(err)),
          );
          return { uri: attempt.uri, done, cancel: attempt.cancel };
        },

        // ── Session (NIP-98 → server-signed cookie) ───────────────────────────
        // The identity is set only once the session exists. On failure the
        // user is signed out of the app but the signer stays connected, so the
        // login page can offer a retry (timeouts and refusals show an error and allow a retry);
        // logout() disconnects it.
        establishSession: async () => {
          const signer = storedSigner();
          if (!signer) {
            set({ ...signedOut });
            return fail(new SignerError('not_connected'));
          }
          set({ isLoading: true, error: null });
          try {
            const session = await createSession();
            if (session.pubkey !== signer.pubkey) throw new SignerError('mismatch');
            if (get().pubkey !== signer.pubkey) set({ displayName: null, avatarUrl: null, nip05: null });
            set({
              pubkey: signer.pubkey,
              npub: pubkeyToNpub(signer.pubkey),
              method: signer.type,
              isAuthenticated: true,
              isLoading: false,
              firstSession: session.firstSession === true,
            });
            return true;
          } catch (err) {
            set({ ...signedOut });
            return fail(err);
          }
        },

        checkSigner: () => {
          const { isAuthenticated, pubkey, method } = get();
          if (!isAuthenticated) return true;
          const signer = storedSigner();
          if (signer && signer.pubkey === pubkey && signer.type === method) return true;
          get().logout();
          return false;
        },

        // ── Logout ────────────────────────────────────────────────────────────
        logout: () => {
          // Deletes the stored connection (and the NIP-46 client key) right away
          void disconnectSigner();
          // Post drafts stay only while signed in
          void deleteAllDrafts();
          // Decrypted lists stay only in memory while signed in
          useBookmarkStore.getState().reset();
          useMuteStore.getState().reset();
          // The block list is the platform's, but stays only while signed in too
          useBlockStore.getState().reset();
          // Tags taken off in this browser
          useRemovedTagStore.getState().reset();
          set({ ...signedOut, isLoading: false, error: null, firstSession: false });
          // Clear server-side session cookie
          fetch('/api/auth/session', { method: 'DELETE' }).catch(() => {});
        },

        // ── Profile ───────────────────────────────────────────────────────────
        updateProfile: (data) => set((s) => ({ ...s, ...data })),

        // ── Error ─────────────────────────────────────────────────────────────
        clearError: () => set({ error: null }),
      };
    },
    {
      name: 'imemory-auth',
      storage: createJSONStorage(() => localStorage),
      // v1: sign-in is NIP-07 / NIP-46 only. Older state may come from
      // nsec or generated accounts, so it starts signed out.
      version: 1,
      migrate: () => ({ ...signedOut }),
      // Only persist non-sensitive identity fields
      partialize: (state) => ({
        pubkey: state.pubkey,
        npub: state.npub,
        method: state.method,
        displayName: state.displayName,
        avatarUrl: state.avatarUrl,
        nip05: state.nip05,
        isAuthenticated: state.isAuthenticated,
      }),
    },
  ),
);

// ── Convenience selectors ─────────────────────────────────────────────────────

export const selectPubkey = (s: AuthState) => s.pubkey;
export const selectNpub = (s: AuthState) => s.npub;
export const selectIsAuthenticated = (s: AuthState) => s.isAuthenticated;
export const selectDisplayName = (s: AuthState) => s.displayName;
