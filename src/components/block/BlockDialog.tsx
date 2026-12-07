'use client';

/**
 * Block or unblock an account. The platform keeps the block (POST /
 * DELETE /api/blocks); the screen hides the account at once and reloads server data once the read
 * index has the change.
 *
 * Blocking offers:
 * - "Hide in other apps too": the account also goes into the user's private NIP-51 mute list
 *   (kind 10000, encrypted to their own key), checked by default. When the list cannot be read
 *   or changed (no NIP-44 in the signer, another app's format) only the platform block is made, and
 *   the dialog or a toast says why.
 * - "Unfollow too", when the user follows them: a new kind 3 the user signs, from the newest list.
 * Unblocking offers "Unmute too" when the account is in the mute list, checked by default.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Modal } from '@/components/ui/Modal/Modal';
import { useViewerPubkey } from '@/hooks/useViewerPubkey';
import { useUIStore } from '@/stores/uiStore';
import { useShallow } from 'zustand/react/shallow';
import { useMuteStore, muteMessageKey } from '@/stores/muteStore';
import { listErrorCode } from '@/stores/own-list-store';
import { BlockError, useBlockStore, waitForBlocksCopy } from '@/stores/blockStore';
import { setFollowing } from '@/lib/nostr/follows';
import { RelayQueryError } from '@/lib/nostr/relay-query';
import { SignerError } from '@/lib/nostr/signer/core';

export interface BlockDialogProps {
  open: boolean;
  onClose: () => void;
  /** the account */
  target: string;
  /** its name as shown on the page */
  name: string;
  mode: 'block' | 'unblock';
}

/** Whether the viewer follows `target` (null: not known) */
function useFollowing(target: string, active: boolean): boolean | null {
  const [following, setFollowingState] = useState<boolean | null>(null);
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    fetch(`/api/user/${target}/follow`, { cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ following: boolean }>) : null))
      .then((d) => !cancelled && setFollowingState(d ? d.following : null))
      .catch(() => !cancelled && setFollowingState(null));
    return () => {
      cancelled = true;
    };
  }, [target, active]);
  return following;
}

export function BlockDialog({ open, onClose, target, name, mode }: BlockDialogProps) {
  const t = useTranslations();
  const router = useRouter();
  const viewer = useViewerPubkey();
  const addToast = useUIStore((s) => s.addToast);
  const setBlocked = useBlockStore((s) => s.setBlocked);
  const applyBlocked = useBlockStore((s) => s.apply);
  const mute = useMuteStore(useShallow((s) => ({ pubkey: s.pubkey, status: s.status, error: s.error, view: s.view })));
  const following = useFollowing(target, open && mode === 'block' && viewer !== null);

  const [hideElsewhere, setHideElsewhere] = useState(true);
  const [unfollow, setUnfollow] = useState(true);
  const [unmute, setUnmute] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** A block made here: hidden on the screen once the dialog's steps are done */
  const pendingBlock = useRef<{ viewer: string; xact: string | null } | null>(null);

  // Server data (the page, its counts and lists) reads the read index's copy of the blocks
  const showBlock = useCallback(() => {
    const pending = pendingBlock.current;
    if (!pending) return;
    pendingBlock.current = null;
    applyBlocked(pending.viewer, target, true);
    void waitForBlocksCopy(pending.xact).then(() => router.refresh());
  }, [applyBlocked, target, router]);
  // Leaving the page still hides the account here
  useEffect(() => showBlock, [showBlock]);

  // The mute list, to offer the private mute (or its removal)
  useEffect(() => {
    if (!open || !viewer) return;
    const s = useMuteStore.getState();
    if (s.pubkey !== viewer || s.status === 'idle' || s.status === 'error') void s.load(viewer, s.status === 'error');
  }, [open, viewer]);

  const listReady = mute.pubkey === viewer && mute.status === 'ready';
  const muted = listReady && mute.view.entries.some((e) => e.name === 'p' && e.value === target);
  // Why the private mute cannot be offered, or null
  const muteUnavailable: string | null =
    mute.pubkey === viewer && mute.status === 'error'
      ? t(muteMessageKey(mute.error ?? 'failed'))
      : listReady && mute.view.locked
        ? t('mutes.errors.locked')
        : null;
  const muteLoading = !listReady && muteUnavailable === null;

  const close = () => {
    if (sending) return;
    setError(null);
    setHideElsewhere(true);
    setUnfollow(true);
    setUnmute(true);
    onClose();
  };

  /** A part after the block that did not work: the block stands, the toast says what is missing */
  const partFailed = (key: 'blocks.muteFailed' | 'blocks.unfollowFailed' | 'blocks.unmuteFailed', err: unknown) => {
    let reason: string;
    if (typeof err === 'string') reason = err;
    else if (err instanceof SignerError) reason = t.has(`signer.errors.${err.code}`) ? t(`signer.errors.${err.code}`) : err.message;
    else if (err instanceof RelayQueryError) reason = t('profile.followListUnavailable');
    else reason = t(muteMessageKey(listErrorCode(err), true));
    addToast(t(key, { reason }), 'warning', 8000);
  };

  /**
   * The private mute after a block: the list read first when it is still loading (the box was
   * checked), so asking for it is never skipped without a word
   */
  async function hideInOtherApps(viewer: string) {
    let s = useMuteStore.getState();
    if (s.pubkey !== viewer || s.status !== 'ready') {
      await s.load(viewer, s.status === 'error');
      s = useMuteStore.getState();
    }
    if (s.status !== 'ready') return partFailed('blocks.muteFailed', t(muteMessageKey(s.error ?? 'failed')));
    if (s.view.locked) return partFailed('blocks.muteFailed', t('mutes.errors.locked'));
    if (s.view.entries.some((e) => e.name === 'p' && e.value === target)) return;
    try {
      await s.mute(viewer, 'p', target);
    } catch (err) {
      partFailed('blocks.muteFailed', err);
    }
  }

  async function confirm() {
    if (!viewer || sending) return;
    setSending(true);
    setError(null);
    const block = mode === 'block';
    let xact: string | null;
    try {
      // A block hides the account on the screen only after the steps below:
      // hidden at once, this dialog's owner (a comment, a post card) would be gone mid-signing
      xact = await setBlocked(viewer, target, block, !block);
    } catch (err) {
      const code = err instanceof BlockError ? err.code : 'failed';
      setError(t(`blocks.errors.${code}`));
      setSending(false);
      return;
    }
    if (block) {
      if (hideElsewhere && !muted && muteUnavailable === null) await hideInOtherApps(viewer);
      if (unfollow && following) {
        try {
          const { platform } = await setFollowing(viewer, target, false);
          if (!platform.ok) throw new Error(platform.reason ?? 'refused');
        } catch (err) {
          partFailed('blocks.unfollowFailed', err);
        }
      }
      addToast(t('blocks.blockedToast', { name }), 'success', 6000);
    } else {
      if (unmute && muted) {
        try {
          await useMuteStore.getState().unmute(viewer, 'p', target);
        } catch (err) {
          partFailed('blocks.unmuteFailed', err);
        }
      }
      addToast(t('blocks.unblockedToast', { name }), 'success');
    }
    setSending(false);
    close();
    if (block) {
      pendingBlock.current = { viewer, xact };
      showBlock();
    } else {
      void waitForBlocksCopy(xact).then(() => router.refresh());
    }
  }

  const button = 'rounded-full px-4 py-2 text-sm font-semibold disabled:opacity-60';
  const check = 'mt-0.5 size-4 shrink-0 accent-primary';
  return (
    <>
      <Modal
        open={open}
        onClose={close}
        title={mode === 'block' ? t('blocks.blockTitle', { name }) : t('blocks.unblockTitle', { name })}
        footer={
          <>
            <button type="button" className={`${button} text-text-secondary`} onClick={close} disabled={sending}>
              {t('blocks.cancel')}
            </button>
            <button
              type="button"
              data-testid="block-confirm"
              className={`${button} ${mode === 'block' ? 'bg-rose-600 text-white' : 'bg-primary text-white'}`}
              onClick={confirm}
              disabled={sending || !viewer}
            >
              {sending ? t('blocks.working') : mode === 'block' ? t('blocks.block') : t('blocks.unblock')}
            </button>
          </>
        }
      >
        <div className="space-y-4 text-sm text-text-secondary" data-testid="block-dialog">
          {mode === 'block' ? (
            <>
              <p className="text-pretty">{t('blocks.explain')}</p>
              <p className="text-pretty text-xs text-text-muted">{t('blocks.onlyHere')}</p>
              <div className="space-y-3">
                {muted ? (
                  <p className="text-xs text-text-muted">{t('blocks.alreadyMuted')}</p>
                ) : (
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className={check}
                      data-testid="block-hide-elsewhere"
                      checked={hideElsewhere && muteUnavailable === null}
                      disabled={muteLoading || muteUnavailable !== null || sending}
                      onChange={(e) => setHideElsewhere(e.target.checked)}
                    />
                    <span>
                      <span className="text-text-primary">{t('blocks.hideElsewhere')}</span>
                      <span className="block text-xs text-text-muted">
                        {muteUnavailable !== null ? t('blocks.hideElsewhereUnavailable', { reason: muteUnavailable }) : muteLoading ? t('mutes.loading') : t('blocks.hideElsewhereHelp')}
                      </span>
                    </span>
                  </label>
                )}
                {following && (
                  <label className="flex items-start gap-2">
                    <input type="checkbox" className={check} data-testid="block-unfollow" checked={unfollow} disabled={sending} onChange={(e) => setUnfollow(e.target.checked)} />
                    <span className="text-text-primary">{t('blocks.unfollowToo')}</span>
                  </label>
                )}
              </div>
            </>
          ) : (
            <>
              <p className="text-pretty">{t('blocks.unblockExplain')}</p>
              {muted && (
                <label className="flex items-start gap-2">
                  <input type="checkbox" className={check} data-testid="block-unmute" checked={unmute} disabled={sending} onChange={(e) => setUnmute(e.target.checked)} />
                  <span>
                    <span className="text-text-primary">{t('blocks.unmuteToo')}</span>
                    <span className="block text-xs text-text-muted">{t('blocks.unmuteHelp')}</span>
                  </span>
                </label>
              )}
            </>
          )}
          {error && <p role="alert" className="text-sm text-rose-500">{error}</p>}
        </div>
      </Modal>
    </>
  );
}
