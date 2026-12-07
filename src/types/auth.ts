// src/types/auth.ts — Nostr auth types
export type { NostrIdentity } from './nostr';

export interface SessionUser {
  pubkey: string;
  npub: string;
  displayName: string | null;
  avatarUrl: string | null;
  nip05: string | null;
}
