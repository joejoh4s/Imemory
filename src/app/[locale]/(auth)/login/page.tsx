'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { AlertTriangle, CheckCircle, Copy, ExternalLink, Link2, QrCode as QrIcon, Zap } from 'lucide-react';
import { Button } from '@/components/ui/Button/Button';
import { Input } from '@/components/ui/Input/Input';
import { QrCode } from '@/components/auth/QrCode';
import { SignerGuide } from '@/components/auth/SignerGuide';
import { useAuthStore, type NostrConnectLogin } from '@/stores/authStore';
import { useUIStore } from '@/stores/uiStore';
import { pubkeyToNpub } from '@/lib/nostr/keys';
import { setAuthUrlListener, storedSigner, subscribeSigner } from '@/lib/nostr/signer';

type LoginMethod = 'nip07' | 'nip46';

// ── Shared Tailwind class constants ──────────────────────────────────────────
const PAGE =
  'min-h-dvh grid place-items-center p-6 bg-[radial-gradient(ellipse_80%_60%_at_50%_-10%,rgba(108,99,255,0.2)_0%,transparent_60%),var(--color-bg-base)]';
const CARD =
  'w-full max-w-[440px] bg-bg-elevated border border-glass-border rounded-[var(--radius-2xl)] p-8 shadow-[var(--shadow-lg),0_0_60px_rgba(108,99,255,0.08)] animate-[fadeInUp_0.3s_ease_forwards]';
const PANEL = 'flex flex-col gap-4 animate-[fadeInUp_0.2s_ease_forwards]';
const LINK = 'text-primary underline';

const shortNpub = (npub: string) => `${npub.slice(0, 12)}…${npub.slice(-6)}`;

export default function LoginPage() {
  const t = useTranslations();
  const router = useRouter();
  const {
    loginWithNip07,
    loginWithBunker,
    startNostrConnectLogin,
    establishSession,
    logout,
    isAuthenticated,
    isLoading,
    error,
    clearError,
  } = useAuthStore();
  const { addToast } = useUIStore();

  const [method, setMethod] = useState<LoginMethod>('nip07');
  const [bunkerInput, setBunkerInput] = useState('');
  const [connect, setConnect] = useState<NostrConnectLogin | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const connectRef = useRef<NostrConnectLogin | null>(null);

  useEffect(() => {
    setAuthUrlListener(setAuthUrl);
    return () => {
      setAuthUrlListener(null);
      connectRef.current?.cancel();
    };
  }, []);

  // A signer that connected but whose session exchange failed: offer a retry
  const signerPubkey = useSyncExternalStore(subscribeSigner, () => storedSigner()?.pubkey ?? null, () => null);
  const pendingNpub = signerPubkey && !isAuthenticated && !isLoading ? pubkeyToNpub(signerPubkey) : null;

  // Runs after the login action has created the signed session (NIP-98)
  const saveSession = async () => {
    const { pubkey, updateProfile } = useAuthStore.getState();
    if (!pubkey) return;
    // Load profile from DB into authStore (fixes displayName showing pubkey after re-login)
    const profileRes = await fetch('/api/auth/session').catch(() => null);
    if (profileRes?.ok) {
      const profile = await profileRes.json() as {
        displayName?: string | null;
        avatarUrl?: string | null;
        nip05?: string | null;
      };
      updateProfile({
        displayName: profile.displayName ?? null,
        avatarUrl: profile.avatarUrl ?? null,
        nip05: profile.nip05 ?? null,
      });
    }
    // Sign-in signs nothing but NIP-98. The relay list (kind 10002) and the Blossom server list
    // (kind 10063) are the walkthrough's and Settings': a list a lookup did not find may only be
    // on a relay that answered too slowly
  };

  const loggedIn = async (success: boolean) => {
    if (!success) return;
    await saveSession();
    // The key's first session on the platform: the walkthrough, once
    if (useAuthStore.getState().firstSession) {
      router.push('/welcome');
      return;
    }
    addToast(t('auth.welcomeBack'), 'success');
    router.push('/feed');
  };

  const handleNip07Login = async () => {
    clearError();
    await loggedIn(await loginWithNip07());
  };

  const handleBunkerLogin = async () => {
    clearError();
    await loggedIn(await loginWithBunker(bunkerInput));
  };

  const handleShowQr = () => {
    clearError();
    setAuthUrl(null);
    const login = startNostrConnectLogin();
    connectRef.current = login;
    setConnect(login);
    void login.done.then((success) => {
      if (connectRef.current !== login) return;
      connectRef.current = null;
      setConnect(null);
      return loggedIn(success);
    });
  };

  const handleCancelQr = () => {
    connectRef.current?.cancel();
    connectRef.current = null;
    setConnect(null);
  };

  const handleRetry = async () => {
    clearError();
    await loggedIn(await establishSession());
  };

  const handleDisconnect = () => {
    clearError();
    logout();
  };

  const copyLink = async () => {
    if (!connect) return;
    await navigator.clipboard.writeText(connect.uri);
    setLinkCopied(true);
    setTimeout(() => setLinkCopied(false), 3000);
  };

  return (
    <main className={PAGE}>
      <div className={CARD}>
        <div className="text-center mb-8">
          <span className="font-display text-3xl font-extrabold gradient-text block mb-2">Imemory</span>
          <p className="text-sm text-text-secondary text-balance">{t('app.tagline')}</p>
        </div>

        {/* Method tabs */}
        <div
          className="flex gap-1 bg-surface border border-border rounded-lg p-1 mb-6"
          role="tablist"
          aria-label="Login method"
        >
          {(['nip07', 'nip46'] as LoginMethod[]).map((m) => (
            <button
              key={m}
              role="tab"
              type="button"
              aria-selected={method === m}
              className={`flex-1 px-3 py-2 rounded-md text-sm font-medium font-sans cursor-pointer whitespace-nowrap text-center transition-all duration-150 ${
                method === m
                  ? 'bg-primary text-white font-semibold shadow-[0_2px_8px_rgba(108,99,255,0.4)]'
                  : 'bg-transparent text-text-muted hover:bg-[rgba(108,99,255,0.1)] hover:text-text-primary'
              }`}
              onClick={() => { setMethod(m); clearError(); }}
            >
              {m === 'nip07' ? t('auth.methodNip07') : t('auth.methodNip46')}
            </button>
          ))}
        </div>

        {/* Error */}
        {error && (
          <div className="flex items-start gap-2 px-4 py-3 mb-4 bg-[rgba(244,63,94,0.1)] border border-[rgba(244,63,94,0.3)] rounded-md text-sm text-rose-500" role="alert" data-testid="login-error">
            <AlertTriangle size={14} aria-hidden="true" className="mt-0.5 shrink-0" />
            <span>{t(`signer.errors.${error}`)}</span>
          </div>
        )}

        {/* Connected signer whose sign-in did not finish: retry or disconnect */}
        {pendingNpub && !connect && (
          <div className="flex flex-col gap-3 p-4 mb-4 bg-surface border border-border rounded-md text-sm text-text-secondary" data-testid="pending-signer">
            <p className="m-0">{t('auth.pendingSigner', { npub: shortNpub(pendingNpub) })}</p>
            <div className="flex gap-2">
              <Button onClick={handleRetry} loading={isLoading} size="sm">{t('auth.retry')}</Button>
              <Button onClick={handleDisconnect} variant="secondary" size="sm" disabled={isLoading}>{t('auth.disconnect')}</Button>
            </div>
          </div>
        )}

        {/* NIP-07 panel */}
        {method === 'nip07' && (
          <div className={PANEL}>
            <p className="text-sm text-text-secondary leading-normal m-0">{t('auth.nip07Desc')}</p>
            <Button onClick={handleNip07Login} loading={isLoading} fullWidth>
              <Zap size={16} aria-hidden="true" />
              {t('auth.loginWithExtension')}
            </Button>
          </div>
        )}

        {/* NIP-46 panel */}
        {method === 'nip46' && (
          <div className={PANEL}>
            <p className="text-sm text-text-secondary leading-normal m-0">{t('auth.nip46Desc')}</p>

            {!connect && (
              <>
                <label className="flex flex-col gap-2 text-sm text-text-secondary">
                  {t('auth.bunkerLabel')}
                  <Input
                    type="text"
                    placeholder={t('auth.bunkerPlaceholder')}
                    value={bunkerInput}
                    onChange={(e) => setBunkerInput(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && bunkerInput.trim() && handleBunkerLogin()}
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
                <Button onClick={handleBunkerLogin} loading={isLoading} disabled={!bunkerInput.trim()} fullWidth>
                  <Link2 size={16} aria-hidden="true" />
                  {t('auth.connectBunker')}
                </Button>

                <div className="flex items-center gap-3 text-xs text-text-muted" aria-hidden="true">
                  <span className="h-px flex-1 bg-border" />
                  {t('auth.or')}
                  <span className="h-px flex-1 bg-border" />
                </div>

                <Button onClick={handleShowQr} variant="secondary" disabled={isLoading} fullWidth>
                  <QrIcon size={16} aria-hidden="true" />
                  {t('auth.showQr')}
                </Button>
              </>
            )}

            {connect && (
              <div className="flex flex-col items-center gap-3" data-testid="nostrconnect">
                <QrCode value={connect.uri} label={t('auth.qrLabel')} />
                <p className="text-sm text-text-secondary text-center m-0" role="status">{t('auth.qrDesc')}</p>
                <code className="block w-full max-h-16 overflow-y-auto font-mono text-[11px] text-text-muted break-all bg-surface border border-border rounded-md p-2" data-testid="nostrconnect-uri">
                  {connect.uri}
                </code>
                <div className="flex gap-2">
                  <Button onClick={copyLink} variant="secondary" size="sm">
                    {linkCopied ? <CheckCircle size={14} className="text-success" aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                    {t('auth.copyLink')}
                  </Button>
                  <Button onClick={handleCancelQr} variant="secondary" size="sm">{t('auth.cancel')}</Button>
                </div>
              </div>
            )}

            {authUrl && (
              <div className="flex flex-col gap-2 p-3 bg-surface border border-border rounded-md text-sm text-text-secondary">
                <span>{t('auth.authUrl')}</span>
                <a href={authUrl} target="_blank" rel="noopener noreferrer" className={`${LINK} inline-flex items-center gap-1`}>
                  {t('auth.openApproval')}
                  <ExternalLink size={12} aria-hidden="true" />
                </a>
              </div>
            )}
          </div>
        )}

        {/* New users: the app creates no accounts and keeps no keys */}
        <SignerGuide />
      </div>
    </main>
  );
}
