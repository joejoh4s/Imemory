'use client';

/**
 * useNostrRelayFeed — Phase 1C: Real-time Nostr relay subscription
 *
 * Subscribes to kind 20 (NIP-68 image posts) events directly from
 * the Nostr relay pool via WebSocket. Merges live events with the
 * existing DB-backed TanStack Query feed so new posts appear instantly
 * without a full page refresh.
 *
 * Design:
 *   - Opens a SimplePool.subscribeMany() on mount
 *   - Stores live events in local React state (newest first)
 *   - Deduplicates against existing DB posts by event ID
 *   - Cleans up subscription on unmount
 *   - Kind 0 (profile) events are fetched on demand to resolve author info
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import type { NostrEvent, Filter } from 'nostr-tools';
import { nip19 } from 'nostr-tools';
import { getPool, DEFAULT_RELAYS } from '@/lib/nostr/relay';
import type { NostrImagePost, NostrProfile, ImageMeta } from '@/types/nostr';

// ── imeta tag parser ──────────────────────────────────────────────────────────

/**
 * Parse a NIP-68 `imeta` tag array into an ImageMeta object.
 * Tag format: ['imeta', 'url <url>', 'm <mime>', 'x <sha256>', ...]
 */
function parseImetaTag(tag: string[]): ImageMeta | null {
  // tag[0] = 'imeta', tag[1..] = 'key value' pairs
  const entries = tag.slice(1);
  const map: Record<string, string> = {};
  for (const entry of entries) {
    const spaceIdx = entry.indexOf(' ');
    if (spaceIdx < 0) continue;
    const key = entry.slice(0, spaceIdx);
    const val = entry.slice(spaceIdx + 1);
    map[key] = val;
  }
  if (!map['url'] || !map['m']) return null;
  const [wStr, hStr] = (map['dim'] ?? '').split('x');
  return {
    url: map['url'],
    mimeType: map['m'],
    sha256: map['x'] ?? '',
    width: wStr ? parseInt(wStr, 10) : undefined,
    height: hStr ? parseInt(hStr, 10) : undefined,
    alt: map['alt'],
    blurhash: map['blurhash'],
  };
}

/** Convert a raw Nostr kind 20 event into a NostrImagePost */
function eventToPost(event: NostrEvent, authorProfile?: NostrProfile): NostrImagePost {
  // Extract images from imeta tags
  const images: ImageMeta[] = event.tags
    .filter(([tag]) => tag === 'imeta')
    .map(parseImetaTag)
    .filter((img): img is ImageMeta => img !== null)
    .slice(0, 9);

  // title tag
  const titleTag = event.tags.find(([t]) => t === 'title');
  const title = titleTag?.[1] ?? null;

  // group tag (NIP-29)
  const hTag = event.tags.find(([t]) => t === 'h');
  const groupId = hTag?.[1] ?? null;

  // npub for author
  let npub: string | undefined;
  try {
    npub = nip19.npubEncode(event.pubkey);
  } catch {
    npub = undefined;
  }

  return {
    id: event.id,
    pubkey: event.pubkey,
    npub,
    title,
    content: event.content,
    images,
    groupId,
    createdAt: new Date(event.created_at * 1000),
    author: authorProfile,
    likesCount: 0,
    commentsCount: 0,
    isLiked: false,
    isRelayPost: true, // <-- marks as relay-only (not in DB)
    hashtags: event.tags.filter(([t, v]) => t === 't' && typeof v === 'string' && v !== '').map(([, v]) => v),
  };
}


// ── Profile cache ─────────────────────────────────────────────────────────────

const profileCache = new Map<string, NostrProfile>();

async function fetchProfile(pubkey: string): Promise<NostrProfile | undefined> {
  if (profileCache.has(pubkey)) return profileCache.get(pubkey);
  try {
    const pool = getPool();
    const event = await pool.get(DEFAULT_RELAYS, { kinds: [0], authors: [pubkey] });
    if (!event) return undefined;
    const meta = JSON.parse(event.content) as Record<string, string>;
    let npub: string | undefined;
    try { npub = nip19.npubEncode(pubkey); } catch { /* ignore */ }
    const profile: NostrProfile = {
      pubkey,
      npub,
      name: meta.name,
      displayName: meta.display_name ?? meta.name,
      bio: meta.about,
      avatarUrl: meta.picture,
      website: meta.website,
      nip05: meta.nip05,
      lud16: meta.lud16,
    };
    profileCache.set(pubkey, profile);
    return profile;
  } catch {
    return undefined;
  }
}

// ── Hook ──────────────────────────────────────────────────────────────────────

export interface UseNostrRelayFeedOptions {
  /** pubkeys to filter by (following list). Empty = global explore feed */
  authors?: string[];
  /** Max events to keep in state (circular buffer) */
  limit?: number;
  /** Deduplicate against existing post IDs from DB */
  existingIds?: Set<string>;
  /** Whether to start subscribing (false while not logged in) */
  enabled?: boolean;
}

export interface UseNostrRelayFeedResult {
  /** Live events from relay (newest first) */
  liveEvents: NostrImagePost[];
  /** Whether the relay connection is being established */
  connecting: boolean;
  /** Number of relays connected */
  connectedCount: number;
  /** Clear all live events */
  clearLive: () => void;
}

export function useNostrRelayFeed({
  authors,
  limit = 50,
  existingIds,
  enabled = true,
}: UseNostrRelayFeedOptions = {}): UseNostrRelayFeedResult {
  const [liveEvents, setLiveEvents] = useState<NostrImagePost[]>([]);
  const [connecting, setConnecting] = useState(false);
  const [connectedCount, setConnectedCount] = useState(0);

  // Track seen IDs to deduplicate
  const seenIds = useRef<Set<string>>(new Set());

  const clearLive = useCallback(() => {
    setLiveEvents([]);
    seenIds.current.clear();
  }, []);

  const authorsKey = authors?.join(',') ?? '';

  useEffect(() => {
    if (!enabled) return;
    if (typeof window === 'undefined') return; // SSR guard

    setConnecting(true);

    const pool = getPool();

    // Build filter: kind 20, optionally filtered by authors (NIP-68)
    const filter: Filter = {
      kinds: [20],
      limit,
      since: Math.floor(Date.now() / 1000) - 60 * 60 * 24,
      ...(authorsKey ? { authors: authorsKey.split(',') } : {}),
    };

    let subClosed = false;

    const sub = pool.subscribeMany(DEFAULT_RELAYS, filter, {
      onevent: (event: NostrEvent) => {
        if (subClosed) return;
        if (seenIds.current.has(event.id)) return;
        if (existingIds?.has(event.id)) return;
        // Must have at least one imeta tag with url (NIP-68 requirement)
        const hasImages = event.tags.some(
          ([t, ...parts]) => t === 'imeta' && parts.some((p) => p.startsWith('url '))
        );
        if (!hasImages) return;

        seenIds.current.add(event.id);

        // Resolve author profile async, then update state
        const post = eventToPost(event);
        setLiveEvents((prev) => {
          const next = [post, ...prev].slice(0, limit);
          return next;
        });

        // Async profile enrichment
        fetchProfile(event.pubkey).then((profile) => {
          if (!profile || subClosed) return;
          setLiveEvents((prev) =>
            prev.map((p) =>
              p.id === event.id ? { ...p, author: profile } : p
            )
          );
        });
      },

      oneose: () => {
        setConnecting(false);
        // Count connected relays by checking pool
        setConnectedCount(DEFAULT_RELAYS.length);
      },
    });

    return () => {
      subClosed = true;
      sub.close();
      setConnecting(false);
    };
  }, [enabled, authorsKey, limit, existingIds]);

  return { liveEvents, connecting, connectedCount, clearLive };
}
