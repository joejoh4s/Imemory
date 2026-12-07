'use client';

/**
 * The sections of /settings as links (each section is a page of its own, so the browser's back
 * button and links work). The current one is marked from the path.
 */
import { AtSign, Ban, Radio, Server, SquareUser, VolumeX, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/navigation';

export const SETTINGS_SECTIONS: readonly {
  id: 'blocked' | 'media' | 'mentions' | 'muted' | 'name' | 'relays'; icon: LucideIcon; label: string;
}[] = [
  { id: 'name', icon: AtSign, label: 'tabName' },
  { id: 'media', icon: Server, label: 'tabMedia' },
  { id: 'muted', icon: VolumeX, label: 'tabMuted' },
  { id: 'blocked', icon: Ban, label: 'tabBlocked' },
  // Who may tag the user, and the tags they can take off
  { id: 'mentions', icon: SquareUser, label: 'tabMentions' },
  { id: 'relays', icon: Radio, label: 'tabRelays' },
];

export function SettingsNav() {
  const t = useTranslations('settings');
  const pathname = usePathname();
  return (
    <nav aria-label={t('title')} className="mb-6 flex flex-wrap gap-1 border-b border-border">
      {SETTINGS_SECTIONS.map(({ id, icon: Icon, label }) => {
        const href = `/settings/${id}`;
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link
            key={id}
            href={href}
            data-testid={`settings-tab-${id}`}
            aria-current={active ? 'page' : undefined}
            className={`-mb-px flex items-center gap-2 border-b-2 px-4 py-2 text-sm font-medium no-underline transition-colors ${
              active ? 'border-primary text-text-primary' : 'border-transparent text-text-secondary hover:text-text-primary'
            }`}
          >
            <Icon size={14} aria-hidden="true" /> {t(label)}
          </Link>
        );
      })}
    </nav>
  );
}
