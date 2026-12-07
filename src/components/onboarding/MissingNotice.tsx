'use client';

/**
 * Shown before a walkthrough step or a settings page (Relays, Media servers) creates a kind 0, 3,
 * 10002 or 10063 from nothing: the lookup found none, but that may only mean the relays
 * holding it answered too slowly (other relays are not waited for beyond 4 s), most of all at a
 * first sign-in. The user retries, or confirms they have none.
 */
import { useTranslations } from 'next-intl';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button/Button';

export function MissingNotice({ what, retrying, onRetry, onConfirm }: { what: string; retrying: boolean; onRetry: () => void; onConfirm: () => void }) {
  const t = useTranslations('welcome.missing');
  return (
    <div className="flex flex-col gap-3 rounded-md border border-[rgba(245,158,11,0.4)] bg-[rgba(245,158,11,0.08)] p-3 text-sm text-text-secondary" role="note" data-testid="missing-notice">
      <p className="m-0 flex items-start gap-2">
        <AlertTriangle size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-amber-500" />
        <span>{t('text', { what })}</span>
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={onRetry} loading={retrying} data-testid="missing-retry">
          <RefreshCw size={14} aria-hidden="true" />
          {t('retry')}
        </Button>
        <Button size="sm" variant="secondary" onClick={onConfirm} disabled={retrying} data-testid="missing-confirm">
          {t('confirm', { what })}
        </Button>
      </div>
    </div>
  );
}
