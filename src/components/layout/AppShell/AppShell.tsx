'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { Home, Compass, Plus, Bell, User, LogOut, Settings } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar/Avatar';
import { Button } from '@/components/ui/Button/Button';
import { ThemeToggle } from '@/components/ui/ThemeToggle/ThemeToggle';
import { useAuthStore } from '@/stores/authStore';
import { useUIStore } from '@/stores/uiStore';
import { CreatePost } from '@/components/post/CreatePost/CreatePost';
import { ImageViewer } from '@/components/post/ImageViewer/ImageViewer';
import { type ReactNode, useEffect } from 'react';
import { syncServerClock } from '@/lib/nostr/clock';
import { relayListOf } from '@/lib/nostr/user-relays';
import { unreadBadge, useUnreadNotifications } from '@/hooks/useUnreadNotifications';

interface AppShellProps {
  children: ReactNode;
}

const NAV_ITEMS = [
  { href: '/feed',          icon: Home,    labelKey: 'nav.feed'          },
  { href: '/explore',       icon: Compass, labelKey: 'nav.explore'       },
  { href: '/notifications', icon: Bell,    labelKey: 'nav.notifications' },
  { href: '/profile',       icon: User,    labelKey: 'nav.profile'       },
  // The account's settings, apart from the profile (2026-11-14); on small screens from the own profile page
  { href: '/settings',      icon: Settings, labelKey: 'nav.settings'     },
];

const BOTTOM_NAV_ITEMS = [
  { href: '/feed',          icon: Home,    labelKey: 'nav.feed'          },
  { href: '/explore',       icon: Compass, labelKey: 'nav.explore'       },
  null, // spacer for compose button
  { href: '/notifications', icon: Bell,    labelKey: 'nav.notifications' },
  { href: '/profile',       icon: User,    labelKey: 'nav.profile'       },
];

// ── Tailwind class helpers ─────────────────────────────────────────────────────
const NAV_LINK_BASE =
  'flex items-center gap-3 px-3 py-3 rounded-[var(--radius-md)] text-text-secondary no-underline text-base font-medium whitespace-nowrap transition-colors duration-150 hover:bg-bg-card hover:text-text-primary';
const NAV_LINK_ACTIVE =
  'bg-[rgba(108,99,255,0.12)] text-primary';
const BOTTOM_ITEM_BASE =
  'flex flex-col items-center gap-[3px] p-2 min-w-[48px] rounded-[var(--radius-md)] text-text-muted no-underline text-[10px] font-medium transition-colors duration-150 hover:text-primary';
const BOTTOM_ITEM_ACTIVE = 'text-primary';

/** The bell's unread count */
function UnreadBadge({ text, label }: { text: string | null; label: string }) {
  if (!text) return null;
  return (
    <span
      data-testid="nav-unread"
      aria-label={label}
      className="absolute -top-1.5 -right-2 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-semibold leading-[18px] text-center"
    >
      {text}
    </span>
  );
}

export function AppShell({ children }: AppShellProps) {
  const t = useTranslations();
  const pathname = usePathname();
  const router = useRouter();
  const { npub, pubkey, displayName, avatarUrl, isAuthenticated, method, logout } = useAuthStore();
  const { setCreatePostOpen, addToast } = useUIStore();
  const unread = useUnreadNotifications();
  const unreadTotal = unread ? unread.social : 0;
  const badge = unreadBadge(unreadTotal);
  const badgeLabel = t('notifications.unreadCount', { count: unreadTotal });

  const localeMatch = pathname.match(/^\/([^/]+)/);
  const locale = localeMatch?.[1] ?? 'en';

  // On mount: localStorage may say "signed in" while the signer connection is
  // gone (older versions, cleared storage), or while the signed session cookie
  // is missing, expired (SESSION_TTL) or for another pubkey. Without a signer
  // the user is signed out; without a session a new one is created with
  // NIP-98, and if that fails the user is signed out of the app (the signer
  // stays connected so the login page can retry).
  useEffect(() => {
    // created_at of every event comes from the server's clock; publishing needs the user's relays
    void syncServerClock();
    if (!isAuthenticated || !pubkey) return;
    if (!useAuthStore.getState().checkSigner()) return;
    void relayListOf(pubkey);
    let cancelled = false;
    fetch('/api/auth/session')
      .then((res) => (res.ok ? (res.json() as Promise<{ authenticated: boolean; pubkey?: string }>) : null))
      .then(async (session) => {
        if (cancelled || !session) return;
        if (!session.authenticated || session.pubkey !== pubkey) {
          const renewed = await useAuthStore.getState().establishSession();
          if (!renewed && !cancelled) addToast(t('auth.sessionRenewFailed'), 'error', 6000);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // only on mount

  const handleLogout = async () => {
    const wasRemote = method === 'nip46';
    // Deletes the signer connection (NIP-46 client key) and the server session
    logout();
    if (wasRemote) addToast(t('auth.nip46RevokeHint'), 'info', 8000);
    router.push(`/${locale}/login`);
  };

  return (
    <div className="grid grid-cols-1 grid-rows-[1fr_auto] min-h-dvh lg:grid-cols-[240px_1fr] lg:grid-rows-[1fr]">

      {/* ─── Desktop Sidebar ─── */}
      <aside
        className="hidden lg:flex flex-col sticky top-0 h-dvh px-4 py-6 border-r border-border bg-bg-base overflow-y-auto scrollbar-thin [scrollbar-color:var(--color-border)_transparent] z-200"
        aria-label="Main navigation"
      >
        {/* Logo */}
        <Link href="/feed" className="flex items-center gap-3 mb-8 px-3 py-2 no-underline">
          <span className="font-display text-xl font-bold gradient-text">Imemory</span>
        </Link>

        {/* Nav links */}
        <nav className="flex flex-col gap-1 mb-4">
          {NAV_ITEMS.map(({ href: rawHref, icon: Icon, labelKey }) => {
            const href = rawHref === '/profile' && npub ? `/profile/${npub}` : rawHref;
            const isActive = pathname.includes(href) || (rawHref === '/profile' && pathname.includes('/profile'));
            return (
              <Link
                key={rawHref}
                href={href}
                className={`${NAV_LINK_BASE} ${isActive ? NAV_LINK_ACTIVE : ''}`}
                aria-current={isActive ? 'page' : undefined}
              >
                <span className="relative shrink-0">
                  <Icon className="size-[22px]" size={22} aria-hidden="true" />
                  {rawHref === '/notifications' && <UnreadBadge text={badge} label={badgeLabel} />}
                </span>
                <span>{t(labelKey)}</span>
              </Link>
            );
          })}

          {/* Compose button */}
          {isAuthenticated && (
            <Button className="mt-4 w-full" onClick={() => setCreatePostOpen(true)} aria-label={t('post.create')}>
              <Plus size={18} aria-hidden="true" />
              {t('post.create')}
            </Button>
          )}
        </nav>

        {/* User section + Theme Toggle + Logout */}
        {isAuthenticated && npub && (
          <div className="mt-auto pt-4 border-t border-border flex flex-col gap-2">
            {/* Theme toggle */}
            <div className="flex items-center justify-between px-1">
              <span className="text-xs text-text-muted font-medium">外觀</span>
              <ThemeToggle variant="full" />
            </div>

            {/* User + Logout */}
            <div className="flex items-center gap-2">
              <Link
                href={`/profile/${npub}`}
                className="flex items-center gap-3 flex-1 min-w-0 no-underline rounded-lg p-2 transition-colors duration-150 hover:bg-bg-card"
              >
                <Avatar src={avatarUrl ?? undefined} alt={displayName ?? npub.slice(0, 12)} size="sm" />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-text-primary truncate">
                    {displayName ?? `${npub.slice(0, 12)}…`}
                  </div>
                  <div className="text-xs text-text-muted truncate">{npub.slice(0, 10)}…</div>
                </div>
              </Link>

              <button
                className="flex items-center justify-center rounded-md text-text-muted bg-transparent border-none cursor-pointer shrink-0 transition-colors duration-150 hover:bg-[rgba(239,68,68,0.12)] hover:text-error size-[34px]"
                onClick={handleLogout}
                aria-label="Sign out"
                title="Sign out"
                type="button"
              >
                <LogOut size={16} aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

      </aside>

      {/* ─── Main content ─── */}
      <main
        className="min-h-dvh pb-[calc(var(--bottom-nav-height)+1rem)] lg:pb-0"
        id="main-content"
      >
        {children}
      </main>

      {/* ─── Mobile Bottom Nav ─── */}
      <nav
        className="fixed bottom-0 h-(--bottom-nav-height) bg-[rgba(10,10,15,0.85)] backdrop-blur-xl border-t border-border flex items-center justify-around px-2 z-200 pb-[env(safe-area-inset-bottom,0)] lg:hidden inset-x-0"
        aria-label="Mobile navigation"
      >
        {BOTTOM_NAV_ITEMS.map((item) => {
          if (item === null) {
            return (
              <button
                key="compose"
                className="bg-linear-to-br from-primary to-secondary rounded-full flex items-center justify-center shadow-[0_4px_16px_rgba(108,99,255,0.4)] transition-transform duration-150 hover:scale-110 hover:shadow-[0_6px_24px_rgba(108,99,255,0.6)] size-11"
                onClick={() => setCreatePostOpen(true)}
                aria-label={t('post.create')}
                type="button"
              >
                <Plus size={20} color="#fff" aria-hidden="true" />
              </button>
            );
          }

          const { href: rawHref, icon: Icon, labelKey } = item;
          const href = rawHref === '/profile' && npub ? `/profile/${npub}` : rawHref;
          const isActive = pathname.includes(href) || (rawHref === '/profile' && pathname.includes('/profile'));
          return (
            <Link
              key={href}
              href={href}
              className={`${BOTTOM_ITEM_BASE} ${isActive ? BOTTOM_ITEM_ACTIVE : ''}`}
              aria-current={isActive ? 'page' : undefined}
              aria-label={rawHref === '/notifications' && badge ? `${t(labelKey)} (${badgeLabel})` : t(labelKey)}
            >
              <span className="relative">
                <Icon size={22} aria-hidden="true" />
                {rawHref === '/notifications' && <UnreadBadge text={badge} label={badgeLabel} />}
              </span>
            </Link>
          );
        })}
      </nav>

      {/* ─── Create Post Modal — global; a new instance per user, so one user's draft never shows for another ─── */}
      <CreatePost key={pubkey ?? 'signed-out'} />

      {/* ─── Image Viewer Lightbox — global ─── */}
      <ImageViewer />
    </div>
  );
}
