'use client';

/**
 * A post's images behind its NIP-36 content-warning. Other
 * clients' posts reach the read index now, so a post may carry one: its images are not shown, nor
 * even loaded, until the viewer chooses "Show anyway". The author's reason is shown when given.
 * A post without a warning renders its children as they are.
 */
import { useState, type ReactNode } from 'react';
import { EyeOff } from 'lucide-react';
import { useTranslations } from 'next-intl';

interface ContentWarningCoverProps {
  /** the post's content-warning: null/undefined = none, '' = no reason given */
  reason: string | null | undefined;
  children: ReactNode;
  className?: string;
}

export function ContentWarningCover({ reason, children, className = '' }: ContentWarningCoverProps) {
  const t = useTranslations('post.contentWarning');
  const [shown, setShown] = useState(false);
  if (reason === null || reason === undefined || shown) return <>{children}</>;
  return (
    <div
      className={`flex aspect-video flex-col items-center justify-center gap-2 rounded-lg bg-bg-elevated px-4 text-center ${className}`}
      role="group"
      aria-label={t('title')}
      data-testid="content-warning"
    >
      <EyeOff size={22} className="text-text-muted" aria-hidden="true" />
      <p className="text-sm font-semibold text-text-primary">{t('title')}</p>
      {reason && <p className="line-clamp-3 text-xs text-text-secondary">{t('reason', { reason })}</p>}
      <button
        type="button"
        onClick={() => setShown(true)}
        className="mt-1 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-text-primary transition-colors duration-150 hover:bg-bg-card"
      >
        {t('show')}
      </button>
    </div>
  );
}

/** A grid tile in place of a content-warned post's thumbnail; the post page has the cover */
export function ContentWarningTile() {
  const t = useTranslations('post.contentWarning');
  return (
    <div className="flex size-full flex-col items-center justify-center gap-1 bg-bg-elevated p-2 text-center" data-testid="content-warning-tile">
      <EyeOff size={18} className="text-text-muted" aria-hidden="true" />
      <span className="text-[11px] leading-tight text-text-muted">{t('title')}</span>
    </div>
  );
}
