'use client';

import { useSearchParams, usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Grid3X3, Repeat2, Heart, MessageCircle, Bookmark, SquareUser } from 'lucide-react';
import { cn } from '@/lib/utils';

type Tab = 'posts' | 'reposts' | 'liked' | 'comments' | 'tagged' | 'bookmarks';

interface ProfileTabsProps {
  activeTab: Tab;
  isOwner?: boolean; // bookmarks tab only shown to profile owner
}

const TABS: { id: Tab; label: 'tabPosts' | 'tabComments' | 'tabReposts' | 'tabLiked' | 'tabTagged' | 'tabBookmarks'; icon: React.ComponentType<{ size?: number; className?: string }>; ownerOnly?: boolean }[] = [
  { id: 'posts',     label: 'tabPosts',     icon: Grid3X3 },
  { id: 'comments',  label: 'tabComments',  icon: MessageCircle },
  { id: 'reposts',   label: 'tabReposts',   icon: Repeat2 },
  { id: 'liked',     label: 'tabLiked',     icon: Heart },
  // Posts that tag this account (shown to everyone)
  { id: 'tagged',    label: 'tabTagged',    icon: SquareUser },
  { id: 'bookmarks', label: 'tabBookmarks', icon: Bookmark, ownerOnly: true },
];

export function ProfileTabs({ activeTab, isOwner = false }: ProfileTabsProps) {
  const t = useTranslations('profile');
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  function handleTab(tab: Tab) {
    const params = new URLSearchParams(searchParams.toString());
    if (tab === 'posts') {
      params.delete('tab');
    } else {
      params.set('tab', tab);
    }
    router.push(`${pathname}?${params.toString()}`);
  }

  const visibleTabs = TABS.filter((t) => !t.ownerOnly || isOwner);

  return (
    <div
      className="flex border-b border-border"
      role="tablist"
      aria-label={t('sections')}
    >
      {visibleTabs.map(({ id, label, icon: Icon }) => {
        const isActive = activeTab === id;
        return (
          <button
            key={id}
            role="tab"
            aria-selected={isActive}
            onClick={() => handleTab(id)}
            className={cn(
              'flex items-center gap-1.5 px-4 py-3 text-xs font-semibold uppercase tracking-wider border-b-2 transition-colors duration-150',
              isActive
                ? 'text-text-primary border-text-primary'
                : 'text-text-muted border-transparent hover:text-text-secondary hover:border-border-hover',
            )}
          >
            <Icon size={13} aria-hidden="true" />
            {t(label)}
          </button>
        );
      })}
    </div>
  );
}
