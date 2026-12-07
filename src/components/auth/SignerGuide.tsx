'use client';

/**
 * "New to Nostr?" on the login page: the signers recommended for this
 * device first, the other devices folded away, and what losing the key means.
 *
 * The device is read from the browser only after hydration (useSyncExternalStore's server snapshot
 * is null), so the server HTML lists every device and never differs from the first client render.
 */
import { useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { KeyRound } from 'lucide-react';
import { DEVICES, RECOMMENDED_SIGNERS, deviceOf, type Device } from '@/lib/signers/recommended';

const LINK = 'text-primary underline';
const noSubscription = () => () => {};
const browserDevice = () => deviceOf(navigator.userAgent, navigator.maxTouchPoints);

function DeviceSigners({ device }: { device: Device }) {
  const t = useTranslations('auth');
  const tabs = { extension: t('methodNip07'), remote: t('methodNip46') };
  return (
    <div className="flex flex-col gap-1" data-testid={`signers-${device}`}>
      <ul className="m-0 pl-5 list-disc flex flex-col gap-1">
        {RECOMMENDED_SIGNERS[device].map((s) => (
          <li key={s.id}>
            <a href={s.url} target="_blank" rel="noopener noreferrer" className={LINK}>{s.name}</a>
            {s.testing && <span className="ml-1 text-xs text-text-muted">{t('signers.testing')}</span>}
            {' — '}
            {t(`signers.notes.${s.id}`)}
          </li>
        ))}
      </ul>
      <p className="m-0 text-xs text-text-muted">{t(`signers.connect.${device}`, tabs)}</p>
    </div>
  );
}

export function SignerGuide() {
  const t = useTranslations('auth');
  const device = useSyncExternalStore(noSubscription, browserDevice, () => null);
  const others = DEVICES.filter((d) => d !== device);

  return (
    <section className="mt-6 p-4 bg-surface border border-border rounded-md text-sm text-text-secondary leading-relaxed" data-testid="signer-guide">
      <h2 className="text-sm font-semibold text-text-primary m-0 mb-1">{t('newToNostrTitle')}</h2>
      <p className="m-0 mb-3">{t('newToNostrDesc')}</p>

      {device && (
        <div className="mb-3" data-testid="my-signers">
          <h3 className="text-sm font-semibold text-text-primary m-0 mb-1">{t('signers.yourDevice', { device: t(`signers.devices.${device}`) })}</h3>
          <DeviceSigners device={device} />
        </div>
      )}

      {device ? (
        <details className="mb-3">
          <summary className="cursor-pointer text-text-primary">{t('signers.otherDevices')}</summary>
          <div className="mt-2 flex flex-col gap-3">
            {others.map((d) => (
              <div key={d}>
                <h3 className="text-sm font-semibold text-text-primary m-0 mb-1">{t(`signers.devices.${d}`)}</h3>
                <DeviceSigners device={d} />
              </div>
            ))}
          </div>
        </details>
      ) : (
        <div className="mb-3 flex flex-col gap-3">
          {DEVICES.map((d) => (
            <div key={d}>
              <h3 className="text-sm font-semibold text-text-primary m-0 mb-1">{t(`signers.devices.${d}`)}</h3>
              <DeviceSigners device={d} />
            </div>
          ))}
        </div>
      )}

      <div className="flex items-start gap-2 p-3 rounded-md border border-[rgba(245,158,11,0.4)] bg-[rgba(245,158,11,0.08)]" role="note" data-testid="key-warning">
        <KeyRound size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-amber-500" />
        <div>
          <p className="m-0 font-semibold text-text-primary">{t('signers.keyTitle')}</p>
          <p className="m-0">{t('signers.keyWarning')}</p>
        </div>
      </div>
    </section>
  );
}
