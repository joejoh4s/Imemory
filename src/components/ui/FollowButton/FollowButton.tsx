'use client';

/**
 * Follow / unfollow: the viewer signs a new kind 3 and sends it to the relays
 * (src/lib/nostr/follows.ts). The button changes at once; the follower lists catch up when the
 * index service has read the new list.
 */
import { useState, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { UserPlus, UserMinus, Loader2 } from 'lucide-react';
import { useUIStore } from '@/stores/uiStore';
import { useSignerErrorToast } from '@/hooks/useSignerErrorToast';
import { setFollowing } from '@/lib/nostr/follows';
import { RelayQueryError } from '@/lib/nostr/relay-query';

interface FollowButtonProps {
  targetPubkey: string;
  viewerPubkey: string;
  initialFollowing?: boolean;
}

const BASE = 'inline-flex items-center gap-1.5 px-4 py-[6px] rounded-full text-xs font-semibold cursor-pointer border transition-all duration-150 disabled:opacity-50 disabled:cursor-not-allowed';
const NOT_FOLLOWING = 'bg-gradient-to-r from-primary to-secondary text-white border-transparent shadow-[0_2px_8px_rgba(108,99,255,0.3)] hover:shadow-[0_4px_16px_rgba(108,99,255,0.5)] hover:brightness-110';
const FOLLOWING = 'bg-transparent text-text-secondary border-border hover:border-error hover:text-error hover:bg-[rgba(239,68,68,0.08)]';
const SKELETON = 'bg-bg-card border-border text-text-muted';

export function FollowButton({ targetPubkey, viewerPubkey, initialFollowing }: FollowButtonProps) {
  const t = useTranslations('profile');
  const { addToast } = useUIStore();
  const signerToast = useSignerErrorToast();
  const [following, setFollowingState] = useState(initialFollowing ?? false);
  const [loading, setLoading] = useState(initialFollowing === undefined);
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    if (initialFollowing !== undefined) return;
    fetch(`/api/user/${targetPubkey}/follow`)
      .then(r => r.json())
      .then((d: { following: boolean }) => { setFollowingState(d.following); setLoading(false); })
      .catch(() => setLoading(false));
  }, [targetPubkey, initialFollowing]);

  async function toggleFollow() {
    if (loading) return;
    setLoading(true);
    const wasFollowing = following;
    setFollowingState(!wasFollowing);
    try {
      const { platform, following: now } = await setFollowing(viewerPubkey, targetPubkey, !wasFollowing);
      if (!platform.ok) throw new Error(`The platform relay refused the follow list: ${platform.reason ?? ''}`);
      setFollowingState(now.includes(targetPubkey));
    } catch (err) {
      setFollowingState(wasFollowing);
      console.warn('[Follow]', err);
      if (err instanceof RelayQueryError) addToast(t('followListUnavailable'), 'error', 6000);
      else if (!signerToast(err)) addToast(t('followFailed'), 'error');
    } finally {
      setLoading(false);
    }
  }

  if (loading && initialFollowing === undefined) {
    return (
      <button className={`${BASE} ${SKELETON}`} disabled aria-label="Loading follow status">
        <Loader2 size={14} className="animate-spin" />
      </button>
    );
  }

  return (
    <button
      className={`${BASE} ${following ? FOLLOWING : NOT_FOLLOWING}`}
      onClick={toggleFollow}
      disabled={loading}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      aria-label={following ? t('unfollow') : t('follow')}
      aria-pressed={following}
    >
      {loading ? (
        <Loader2 size={14} className="animate-spin" />
      ) : following ? (
        <>
          <UserMinus size={14} />
          {hovered ? t('unfollow') : t('following')}
        </>
      ) : (
        <>
          <UserPlus size={14} />
          {t('follow')}
        </>
      )}
    </button>
  );
}
