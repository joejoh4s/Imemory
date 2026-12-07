/**
 * Nostr-specific TypeScript types
 */

import type { ImagePerson, MentionViews } from '@/lib/mentions/rules';

// ── Auth ──────────────────────────────────────────────────────────────────────

export interface NostrIdentity {
  pubkey: string;    // hex
  npub: string;      // bech32
  method: 'nip07' | 'nip46';
}

// ── NIP-68 Image Post ─────────────────────────────────────────────────────────

export interface ImageMeta {
  url: string;
  mimeType: string;
  sha256: string;
  width?: number;
  height?: number;
  alt?: string;
  blurhash?: string;
  /** NIP-94 thumb: a small copy for grids */
  thumb?: string;
  /** People tagged on this image, whole pixels of its size */
  people?: ImagePerson[];
}

export interface NostrImagePost {
  id: string;         // Nostr event ID (64-char hex for relay posts, UUID for DB posts)
  pubkey: string;
  npub?: string;
  title: string | null;
  content: string;
  images: ImageMeta[]; // max 9
  groupId: string | null;
  createdAt: Date;
  deletedAt?: Date | null; // set when post is soft-deleted
  /** NIP-36 content-warning: null or absent = none, '' = no reason given */
  contentWarning?: string | null;
  /** The event's NIP-24 `t` tags, when the post came with its event (relay posts; mutes) */
  hashtags?: string[];
  // Resolved from DB
  author?: NostrProfile;
  likesCount?: number;
  commentsCount?: number;
  repostsCount?: number;
  isLiked?: boolean;
  isReposted?: boolean;
  /** How the caption's mentions and the tagged people show (src/lib/mentions/views.ts), by pubkey */
  mentions?: MentionViews;
  /** People the post tags without naming them in its caption (`p` only), in tag order */
  tagged?: string[];
  /** True when this post came from a Nostr relay (not indexed in DB).
   *  Interactions (like, repost) must use Nostr events directly instead of REST API. */
  isRelayPost?: boolean;
}


// ── Nostr Profile (kind 0) ────────────────────────────────────────────────────

export interface NostrProfile {
  pubkey: string;
  npub?: string;
  name?: string;
  displayName?: string;
  bio?: string;
  avatarUrl?: string;
  website?: string;
  nip05?: string;
  lud16?: string;       // Lightning Address
}

// ── Feed & Pagination ─────────────────────────────────────────────────────────

export interface FeedPage {
  posts: NostrImagePost[];
  nextCursor: string | null; // ISO timestamp or event ID
}

// ── Storage ───────────────────────────────────────────────────────────────────

export type StorageType = 'blossom' | 'url';

export interface UploadResult {
  url: string;
  sha256: string;
  storageType: StorageType;
  width?: number;
  height?: number;
  blurhash?: string;
}

// ── Groups (NIP-29) ───────────────────────────────────────────────────────────

export type GroupRule =
  | { type: 'open' }
  | { type: 'invite_only' }
  | { type: 'follow_count'; min: number }
  | { type: 'account_age_days'; min: number }
  | { type: 'zap_amount_msat'; min: number };

export interface NostrGroupInfo {
  id: string;         // "<relay>/<group-id>"
  relay: string;
  groupSlug: string;
  name: string;
  description?: string;
  ownerId: string;
  rules: GroupRule[];
  visibility: 'public' | 'private';
  zapGateMsat?: bigint;
  membersCount?: number;
}
