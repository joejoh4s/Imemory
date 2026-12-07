'use client';

import { useState, useCallback } from 'react';
import { BadgeCheck, X, Users } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Avatar } from '@/components/ui/Avatar/Avatar';
import { Link } from '@/i18n/navigation';
import { FollowButton } from '@/components/ui/FollowButton/FollowButton';
import { useAuthStore } from '@/stores/authStore';

interface UserSummary {
  pubkey: string;
  npub: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  nip05: string | null;
  /** a platform name its kind 0 names */
  verified?: boolean;
}

interface FollowersModalProps {
  pubkey: string;
  followersCount: number;
  followingCount: number;
}

export function FollowersModal({ pubkey, followersCount, followingCount }: FollowersModalProps) {
  const tn = useTranslations('names');
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'followers' | 'following'>('followers');
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const { pubkey: viewerPubkey } = useAuthStore();

  const openModal = useCallback(async (m: 'followers' | 'following') => {
    setMode(m);
    setOpen(true);
    setLoading(true);
    setUsers([]);
    try {
      const res = await fetch(`/api/users/${pubkey}/${m}`);
      if (res.ok) {
        const data = await res.json() as { users: UserSummary[] };
        setUsers(data.users);
      }
    } catch { /* ignore */ } finally {
      setLoading(false);
    }
  }, [pubkey]);

  return (
    <>
      {/* Stats row — clickable */}
      <div className="flex gap-6">
        <div className="flex flex-col items-center cursor-pointer group" onClick={() => openModal('followers')} role="button" tabIndex={0} aria-label={`${followersCount} followers`} onKeyDown={(e) => e.key === 'Enter' && openModal('followers')}>
          <strong className="text-base font-bold text-text-primary group-hover:text-primary transition-colors">{followersCount}</strong>
          <span className="text-xs text-text-muted group-hover:text-primary transition-colors">Followers</span>
        </div>
        <div className="flex flex-col items-center cursor-pointer group" onClick={() => openModal('following')} role="button" tabIndex={0} aria-label={`${followingCount} following`} onKeyDown={(e) => e.key === 'Enter' && openModal('following')}>
          <strong className="text-base font-bold text-text-primary group-hover:text-primary transition-colors">{followingCount}</strong>
          <span className="text-xs text-text-muted group-hover:text-primary transition-colors">Following</span>
        </div>
      </div>

      {/* Modal overlay */}
      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)' }}
          onClick={() => setOpen(false)}
        >
          <div
            className="bg-bg-elevated border border-(--glass-border) rounded-2xl w-full max-w-sm max-h-[70vh] flex flex-col shadow-(--shadow-lg)"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-border">
              {/* Tab switcher */}
              <div className="flex gap-1 bg-surface border border-border rounded-md p-0.5">
                {(['followers', 'following'] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => openModal(m)}
                    className={`px-3 py-1.5 rounded-sm text-sm font-medium transition-all ${
                      mode === m
                        ? 'bg-primary text-white shadow-sm'
                        : 'text-text-muted hover:text-text-primary'
                    }`}
                  >
                    {m === 'followers' ? `Followers (${followersCount})` : `Following (${followingCount})`}
                  </button>
                ))}
              </div>
              <button
                onClick={() => setOpen(false)}
                className="p-1.5 text-text-muted hover:text-text-primary bg-transparent border-none cursor-pointer rounded-full hover:bg-surface transition-colors"
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            {/* List */}
            <div className="overflow-y-auto flex-1 p-2">
              {loading ? (
                <div className="flex items-center justify-center py-12 text-text-muted text-sm">
                  Loading...
                </div>
              ) : users.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 gap-3 text-text-muted">
                  <Users size={32} className="opacity-40" />
                  <span className="text-sm">{mode === 'followers' ? 'No followers yet.' : 'Not following anyone yet.'}</span>
                </div>
              ) : (
                users.map((user) => {
                  const handle = user.npub ?? user.pubkey;
                  const name = user.displayName ?? `${handle.slice(0, 12)}\u2026`;
                  const isSelf = viewerPubkey === user.pubkey;
                  return (
                    <div
                      key={user.pubkey}
                      className="flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-surface transition-colors group"
                    >
                      {/* Avatar + name — clickable to profile */}
                      <Link
                        href={`/profile/${handle}`}
                        className="flex items-center gap-3 flex-1 min-w-0 no-underline"
                        onClick={() => setOpen(false)}
                      >
                        <Avatar src={user.avatarUrl ?? undefined} alt={name} size="sm" />
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-semibold text-text-primary group-hover:text-primary truncate transition-colors">{name}</p>
                          {user.nip05 && (
                            <p className="flex items-center gap-1 text-xs text-text-secondary truncate">
                              <span className="truncate">{user.nip05}</span>
                              {user.verified && <BadgeCheck size={12} className="shrink-0 text-primary" role="img" aria-label={tn('verified')} />}
                            </p>
                          )}
                          {!user.nip05 && (
                            <p className="text-xs text-text-muted font-mono truncate">{handle.slice(0, 16)}\u2026</p>
                          )}
                        </div>
                      </Link>
                      {/* Follow button — hidden for self */}
                      {viewerPubkey && !isSelf && (
                        <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
                          <FollowButton
                            targetPubkey={user.pubkey}
                            viewerPubkey={viewerPubkey}
                          />
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
