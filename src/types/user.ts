// src/types/user.ts — Nostr user types
export type { NostrProfile } from './nostr';

export interface UserWithStats {
  pubkey: string;
  npub: string | null;
  displayName: string | null;
  bio: string | null;
  avatarUrl: string | null;
  website: string | null;
  nip05: string | null;
  lud16: string | null;
  relays: string[];
  createdAt: Date;
  _count: {
    posts: number;
    followers: number; // from NostrFollow where followingPubkey = pubkey
    following: number; // from NostrFollow where followerPubkey = pubkey
  };
}
