'use client';

/**
 * Walkthrough step 1: the profile (kind 0). The form starts from the newest kind 0
 * the lookup found; saving writes only the changed fields into the newest version there is then
 * (saveProfile reads it again), so fields other clients set stay. With none found, the user first
 * retries or confirms (MissingNotice). The avatar is converted like a post image (processImage).
 */
import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { NostrEvent } from 'nostr-tools';
import { Camera, Loader2 } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar/Avatar';
import { Button } from '@/components/ui/Button/Button';
import { useAuthStore } from '@/stores/authStore';
import { useSignerErrorToast } from '@/hooks/useSignerErrorToast';
import { profileFieldsOf, saveProfile, type ProfileFields } from '@/lib/nostr/profile';
import { RelayQueryError } from '@/lib/nostr/relay-query';
import { ImageProcessingError } from '@/lib/storage/image-processor';
import { uploadAvatar } from '@/lib/storage/avatar-upload';
import { MissingNotice } from './MissingNotice';
import { INPUT, LABEL } from './styles';

type Edited = Pick<ProfileFields, 'displayName' | 'bio' | 'avatarUrl'>;

export interface ProfileStepProps {
  pubkey: string;
  current: NostrEvent | null;
  confirmedNew: boolean;
  retrying: boolean;
  onRetry: () => void;
  onConfirmNew: () => void;
  onSaved: (event: NostrEvent) => void;
}

export function ProfileStep({ pubkey, current, confirmedNew, retrying, onRetry, onConfirmNew, onSaved }: ProfileStepProps) {
  const t = useTranslations('welcome');
  const tp = useTranslations('post');
  const updateProfile = useAuthStore((s) => s.updateProfile);
  const signerToast = useSignerErrorToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const loaded = profileFieldsOf(current);
  const [form, setForm] = useState<Edited>({ displayName: loaded.displayName, bio: loaded.bio, avatarUrl: loaded.avatarUrl });
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const missing = current === null && !confirmedNew;
  const blocked = missing;
  const changes = (Object.keys(form) as (keyof Edited)[]).filter((k) => form[k].trim() !== loaded[k].trim());

  const pickAvatar = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const url = await uploadAvatar(file);
      setForm((f) => ({ ...f, avatarUrl: url }));
    } catch (err) {
      setError(err instanceof ImageProcessingError ? tp(`imageErrors.${err.code}`, { name: file.name }) : t('profile.uploadFailed'));
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const { event, platform } = await saveProfile(pubkey, Object.fromEntries(changes.map((k) => [k, form[k]])));
      if (!platform.ok) throw new Error(t('relayRefused'));
      const saved = profileFieldsOf(event);
      updateProfile({ displayName: saved.displayName || null, avatarUrl: saved.avatarUrl || null });
      onSaved(event);
    } catch (err) {
      if (err instanceof RelayQueryError) setError(t('relayUnavailable'));
      else if (!signerToast(err)) setError(err instanceof Error ? err.message : t('failed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-4" data-testid="step-profile-form">
      {missing && <MissingNotice what={t('missing.profile')} retrying={retrying} onRetry={onRetry} onConfirm={onConfirmNew} />}
      <fieldset disabled={blocked} className="m-0 flex flex-col gap-4 border-0 p-0 disabled:opacity-60">
        <div className="flex items-center gap-4">
          <div className="relative">
            <Avatar src={form.avatarUrl || undefined} alt={form.displayName || t('profile.avatar')} size="lg" />
            <button
              type="button"
              className="absolute -bottom-1 -right-1 flex size-7 cursor-pointer items-center justify-center rounded-full border-2 border-bg-card bg-primary text-white disabled:opacity-50"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              aria-label={t('profile.avatar')}
            >
              {uploading ? <Loader2 size={12} className="animate-spin" aria-hidden="true" /> : <Camera size={12} aria-hidden="true" />}
            </button>
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => pickAvatar(e.target.files?.[0])} aria-label={t('profile.avatar')} />
          </div>
          <p className="m-0 text-xs text-text-muted">{t('profile.avatarHint')}</p>
        </div>
        <label className={LABEL}>
          {t('profile.displayName')}
          <input className={INPUT} value={form.displayName} maxLength={64} onChange={(e) => setForm((f) => ({ ...f, displayName: e.target.value }))} data-testid="welcome-display-name" />
        </label>
        <label className={LABEL}>
          {t('profile.bio')}
          <textarea className={`${INPUT} min-h-20 resize-y`} value={form.bio} maxLength={300} rows={3} onChange={(e) => setForm((f) => ({ ...f, bio: e.target.value }))} data-testid="welcome-bio" />
        </label>
        {error && <p role="alert" className="m-0 text-sm text-rose-500">{error}</p>}
        <div>
          <Button onClick={save} loading={saving} disabled={uploading || changes.length === 0} data-testid="welcome-save-profile">
            {t('profile.save')}
          </Button>
        </div>
      </fieldset>
    </div>
  );
}
