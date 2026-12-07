/**
 * The signed-in user's blocks in the browser: the accounts they block, read once per
 * session from GET /api/blocks (the platform keeps them, never a Nostr event), changed through
 * POST / DELETE /api/blocks. Screens hide what the user blocks at once from this list
 * (useMuteFilter); server data reads the read index's copy, which follows a moment later
 * (`waitForBlocksCopy`). Who blocks the user is never sent to the browser: the server leaves that
 * out of what it sends. Cleared on sign-out.
 */
import { create } from 'zustand';

export type BlockErrorCode = 'invalid_pubkey' | 'self' | 'block_limit' | 'rate_limited' | 'unauthorized' | 'failed';

export class BlockError extends Error {
  constructor(public code: BlockErrorCode) {
    super(`Block change failed: ${code}`);
    this.name = 'BlockError';
  }
}

export interface BlockDeps {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

const defaultDeps: BlockDeps = {
  fetch: (...args) => fetch(...args),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
};

let deps: BlockDeps = defaultDeps;

/** Tests only */
export function setBlockDeps(next: Partial<BlockDeps> | null): void {
  deps = next ? { ...defaultDeps, ...next } : defaultDeps;
}

interface BlockState {
  pubkey: string | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** accounts the user blocks, newest first */
  blocked: string[];
  /** accounts being blocked or unblocked */
  pending: string[];
  load: (viewer: string, force?: boolean) => Promise<void>;
  /**
   * Block or unblock on the platform. Resolves to the change's transaction id (null: it was so
   * already); throws BlockError. `show: false` leaves the list here as it is until `apply` (the
   * block dialog keeps the content on the screen until its other steps are done).
   */
  setBlocked: (viewer: string, target: string, block: boolean, show?: boolean) => Promise<string | null>;
  /** Put a change made with `show: false` into the list */
  apply: (viewer: string, target: string, block: boolean) => void;
  reset: () => void;
}

async function errorOf(res: Response): Promise<BlockError> {
  if (res.status === 401) return new BlockError('unauthorized');
  if (res.status === 429) return new BlockError('rate_limited');
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  const known: BlockErrorCode[] = ['invalid_pubkey', 'self', 'block_limit'];
  return new BlockError(known.includes(body.error as BlockErrorCode) ? (body.error as BlockErrorCode) : 'failed');
}

/** Bumped on sign-out: answers to requests from before it change nothing */
let generation = 0;
let loading: Promise<void> | null = null;

export const useBlockStore = create<BlockState>()((set, get) => ({
  pubkey: null,
  status: 'idle',
  blocked: [],
  pending: [],

  load: (viewer, force = false) => {
    const s = get();
    if (s.pubkey === viewer && loading) return loading;
    if (!force && s.pubkey === viewer && s.status === 'ready') return Promise.resolve();
    set({ pubkey: viewer, status: 'loading', ...(s.pubkey === viewer ? {} : { blocked: [], pending: [] }) });
    const started = generation;
    const run = (async () => {
      try {
        const res = await deps.fetch('/api/blocks', { cache: 'no-store' });
        if (!res.ok) throw await errorOf(res);
        const { blocks } = (await res.json()) as { blocks: { pubkey: string }[] };
        if (started === generation && get().pubkey === viewer) set({ status: 'ready', blocked: blocks.map((b) => b.pubkey) });
      } catch {
        if (started === generation && get().pubkey === viewer) set({ status: 'error' });
      } finally {
        loading = null;
      }
    })();
    loading = run;
    return run;
  },

  setBlocked: async (viewer, target, block, show = true) => {
    const started = generation;
    set((s) => ({ pending: [...s.pending, target] }));
    try {
      const res = await deps.fetch('/api/blocks', {
        method: block ? 'POST' : 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pubkey: target }),
      });
      if (!res.ok) throw await errorOf(res);
      const { xact } = (await res.json()) as { xact: string | null };
      if (started === generation && show) get().apply(viewer, target, block);
      return xact;
    } finally {
      if (started === generation) set((s) => ({ pending: s.pending.filter((p) => p !== target) }));
    }
  },

  apply: (viewer, target, block) => {
    if (get().pubkey !== viewer) return;
    set((s) => {
      const rest = s.blocked.filter((p) => p !== target);
      return { blocked: block ? [target, ...rest] : rest };
    });
  },

  reset: () => {
    generation++;
    loading = null;
    set({ pubkey: null, status: 'idle', blocked: [], pending: [] });
  },
}));

export const BLOCKS_COPY_WAIT_MS = 6_000;
const POLL_MS = 300;

/**
 * Wait until the read index has the change `xact` (GET /api/blocks/copied), so a reload of server
 * data shows it. Resolves false when the time passes first (the index service is behind); callers
 * reload either way. Nothing to wait for without an xact.
 */
export async function waitForBlocksCopy(xact: string | null, timeoutMs = BLOCKS_COPY_WAIT_MS): Promise<boolean> {
  if (!xact) return true;
  const end = deps.now() + timeoutMs;
  for (;;) {
    try {
      const res = await deps.fetch(`/api/blocks/copied?xact=${encodeURIComponent(xact)}`, { cache: 'no-store' });
      if (res.ok && ((await res.json()) as { copied: boolean }).copied) return true;
    } catch {
      // again until the time is up
    }
    if (deps.now() + POLL_MS > end) return false;
    await deps.sleep(POLL_MS);
  }
}
