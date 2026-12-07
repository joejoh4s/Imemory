/**
 * The common part of the stores over the user's own NIP-51 lists (bookmarks, mutes): the
 * list loaded once per session when a screen first needs it, kept in memory only, one change at
 * a time, nothing written back after a sign-out. Each store keeps its own view of the list
 * (`project`), e.g. the bookmarked ids or the mute rules.
 */
import { latestOwnEvent } from '@/lib/nostr/user-relays';
import { decryptFromSelf, encryptToSelf } from '@/lib/nostr/signer';
import { signAndPublish } from '@/lib/nostr/publish';
import { nowSeconds } from '@/lib/nostr/clock';
import { RelayQueryError } from '@/lib/nostr/relay-query';
import { SignerError } from '@/lib/nostr/signer/core';
import {
  changeOwnList,
  forgetOwnLists,
  ListError,
  readOwnList,
  type ListChange,
  type OwnList,
  type OwnListDeps,
} from '@/lib/nostr/lists/own-list';

/** Why a list could not be loaded or changed: a SignerError or ListError code, or `relay` */
export type ListErrorCode = SignerError['code'] | ListError['code'] | 'relay' | 'failed';

export function listErrorCode(err: unknown): ListErrorCode {
  if (err instanceof SignerError || err instanceof ListError) return err.code;
  if (err instanceof RelayQueryError) return 'relay';
  return 'failed';
}

const OWN_MESSAGES = new Set<ListErrorCode>([
  'unsupported', 'rejected', 'locked', 'full', 'not_saved', 'newer', 'future', 'relay', 'failed',
]);

/**
 * The message key for an error code: the list's own words under `<ns>.errors` (a refusal to
 * encrypt mentions an old remote-signer connection), or the signer's. `saving`: from a change.
 */
export function listMessageKey(ns: string, code: ListErrorCode, saving = false): string {
  if (saving && code === 'failed') return `${ns}.errors.not_saved`;
  return OWN_MESSAGES.has(code) ? `${ns}.errors.${code}` : `signer.errors.${code}`;
}

export const defaultListDeps: OwnListDeps = {
  latest: latestOwnEvent,
  encrypt: encryptToSelf,
  decrypt: decryptFromSelf,
  publish: (template) => signAndPublish(template),
  now: nowSeconds,
};

export interface OwnListState<V> {
  pubkey: string | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  error: ListErrorCode | null;
  /** The store's view of the list (empty until loaded) */
  view: V;
  /** Keys of the items being changed */
  pending: string[];
  /** Load the list for `pubkey` (once; again with `force` or after an error) */
  load: (pubkey: string, force?: boolean) => Promise<void>;
  /**
   * Queue a change of the items `keys` (marked pending at once, so a second click sees it).
   * `make` builds it from the current view when its turn comes. Resolves to the view after it;
   * throws ListError, SignerError, RelayQueryError.
   */
  change: (pubkey: string, keys: string[], make: (view: V) => ListChange) => Promise<V>;
  reset: () => void;
}

type SetState<V> = (partial: Partial<OwnListState<V>> | ((s: OwnListState<V>) => Partial<OwnListState<V>>)) => void;

export interface OwnListOptions<V> {
  kind: number;
  /** The view of a list; `empty` is the view before one is loaded */
  project: (list: OwnList) => V;
  empty: V;
  /** The dependencies (tests replace them) */
  deps: () => OwnListDeps;
}

/** The core state and actions; a store spreads it and adds its own actions on `change` (and wraps `reset` for its own state) */
export function ownListSlice<V>(opts: OwnListOptions<V>, set: SetState<V>, get: () => OwnListState<V>): OwnListState<V> {
  const { kind, project, empty } = opts;
  let loading: Promise<void> | null = null;
  /** Which load `loading` is, so an older load finishing never clears a newer one */
  let loadToken: object | null = null;
  /** One change at a time, so two quick clicks never build on the same version */
  let queue: Promise<unknown> = Promise.resolve();
  /** Bumped on sign-out: work started before it writes nothing afterwards */
  let generation = 0;
  /** Bumped when a change writes its view: a load that read the list before it keeps out */
  let writes = 0;

  /** A change, started again once from the newest list when the relay holds a newer one */
  async function changeList(pubkey: string, c: ListChange): Promise<OwnList> {
    try {
      return await changeOwnList(pubkey, kind, c, opts.deps());
    } catch (err) {
      if (err instanceof ListError && err.code === 'newer') return changeOwnList(pubkey, kind, c, opts.deps());
      throw err;
    }
  }

  return {
    pubkey: null,
    status: 'idle',
    error: null,
    view: empty,
    pending: [],

    load: (pubkey, force = false) => {
      const s = get();
      if (s.pubkey === pubkey && loading) return loading;
      if (!force && s.pubkey === pubkey && s.status === 'ready') return Promise.resolve();
      set({ pubkey, status: 'loading', error: null, ...(s.pubkey === pubkey ? {} : { view: empty, pending: [] }) });
      const started = generation;
      const writesAtStart = writes;
      const token = {};
      loadToken = token;
      // A change that finished meanwhile wrote a newer view (and status ready): it stands
      const current = () => started === generation && writesAtStart === writes && get().pubkey === pubkey;
      const run: Promise<void> = (async () => {
        try {
          const list = await readOwnList(pubkey, kind, opts.deps());
          if (current()) set({ status: 'ready', view: project(list) });
        } catch (err) {
          if (current()) set({ status: 'error', error: listErrorCode(err) });
        } finally {
          if (loadToken === token) loading = null;
        }
      })();
      loading = run;
      return run;
    },

    change: (pubkey, keys, make) => {
      const started = generation;
      set((s) => ({ pending: [...s.pending, ...keys] }));
      const task = queue.then(async () => {
        if (started !== generation) throw new SignerError('not_connected', 'Signed out');
        try {
          const current = get().pubkey === pubkey ? get().view : empty;
          const view = project(await changeList(pubkey, make(current)));
          // Not after a sign-out (generation); a store never loaded in this session takes the list
          const owner = get().pubkey;
          if (started === generation && (owner === pubkey || owner === null)) {
            writes++;
            set({ pubkey, status: 'ready', error: null, view });
          }
          return view;
        } finally {
          if (started === generation) set((s) => ({ pending: s.pending.filter((k) => !keys.includes(k)) }));
        }
      });
      queue = task.catch(() => {});
      return task;
    },

    reset: () => {
      forgetOwnLists();
      generation++;
      loading = null;
      set({ pubkey: null, status: 'idle', error: null, view: empty, pending: [] });
    },
  };
}
