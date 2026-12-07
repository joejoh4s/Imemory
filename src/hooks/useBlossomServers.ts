'use client';

/**
 * The signed-in user's Blossom server list (kind 10063) from the relays: the composer mirrors
 * new images to its mirrors, Settings → Media servers edits it. null = no list was found.
 *
 * Read like every other list the user changes (latestOwnEvent: the platform relay, which must
 * answer, plus the user's write relays), so a list saved from this answer never replaces one the
 * lookup simply did not get: when the platform relay does not answer the query fails instead.
 */
import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/lib/query/keys';
import { BLOSSOM_SERVER_LIST_KIND, serversOf } from '@/lib/blossom/servers';
import { latestOwnEvent } from '@/lib/nostr/user-relays';

export async function fetchBlossomServers(pubkey: string): Promise<string[] | null> {
  const latest = await latestOwnEvent(pubkey, BLOSSOM_SERVER_LIST_KIND);
  return latest ? serversOf(latest) : null;
}

export function useBlossomServers(pubkey: string | null | undefined, enabled = true) {
  return useQuery({
    queryKey: queryKeys.blossomServers(pubkey ?? ''),
    queryFn: () => fetchBlossomServers(pubkey!),
    enabled: Boolean(pubkey) && enabled,
    staleTime: 5 * 60_000,
    retry: 1,
  });
}
