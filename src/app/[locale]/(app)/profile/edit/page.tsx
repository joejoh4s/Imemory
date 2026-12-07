'use client';

import { useState, useRef, useEffect } from 'react';
import { useRouter } from '@/i18n/navigation';
import { User, Camera, Loader2, Check, X, Link2, FileText, AtSign } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Avatar } from '@/components/ui/Avatar/Avatar';
import { useAuthStore } from '@/stores/authStore';
import { loadProfile, saveProfile } from '@/lib/nostr/profile';
import { RelayQueryError } from '@/lib/nostr/relay-query';
import { waitForIndex } from '@/lib/nostr/wait-for-index';
import { useSignerErrorToast } from '@/hooks/useSignerErrorToast';
import { ImageProcessingError } from '@/lib/storage/image-processor';
import { uploadAvatar } from '@/lib/storage/avatar-upload';

interface FormState {
  displayName: string;
  bio: string;
  website: string;
  nip05: string;
  avatarUrl: string;
}

// ── Tailwind class constants ──────────────────────────────────────────────────
const INPUT_CLS =
  'w-full bg-bg-input border border-border rounded-[var(--radius-md)] text-text-primary px-4 py-3 text-base font-sans transition-colors duration-150 outline-none placeholder:text-text-muted focus:border-border-focus focus:shadow-[0_0_0_3px_rgba(108,99,255,0.15)]';
const LABEL_CLS = 'flex items-center gap-1.5 text-sm font-medium text-text-secondary mb-1.5';

/**
 * Edit the profile (kind 0). Only the profile: the account's settings are under /settings
 *.
 */
export default function EditProfilePage() {
  const ts = useTranslations('settings');
  const tprofile = useTranslations('profile');
  const tp = useTranslations('post');
  const router = useRouter();
  const { pubkey, npub, updateProfile } = useAuthStore();
  const signerToast = useSignerErrorToast();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [form, setForm] = useState<FormState>({ displayName: '', bio: '', website: '', nip05: '', avatarUrl: '' });
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The profile as the relays have it; null until loaded, and saving waits for it */
  const [loaded, setLoaded] = useState<FormState | null>(null);

  // Load the newest profile (kind 0) from the relays, not the read index: a save writes the
  // changed fields into it, and an empty form must never be saved over a profile
  useEffect(() => {
    if (!pubkey) return;
    let cancelled = false;
    loadProfile(pubkey)
      .then(({ fields }) => {
        if (cancelled) return;
        setForm(fields);
        setLoaded(fields);
        if (fields.avatarUrl) setAvatarPreview(fields.avatarUrl);
      })
      .catch(() => { if (!cancelled) setError(ts('profileLoadFailed')); });
    return () => { cancelled = true; };
  }, [pubkey, ts]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setForm(f => ({ ...f, [e.target.name]: e.target.value }));
    setSaved(false);
  };

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !pubkey) return;
    setUploading(true);
    setError(null);
    try {
      // Avatars follow the post image rules: the server only checks them
      const url = await uploadAvatar(file).catch((err: unknown) => {
        if (err instanceof ImageProcessingError) throw new Error(tp(`imageErrors.${err.code}`, { name: file.name }));
        throw err;
      });
      setAvatarPreview(url);
      setForm(f => ({ ...f, avatarUrl: url }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Avatar upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pubkey || !loaded) return;
    // Only what the user changed is written; other fields stay as the newest version has them
    const changes = Object.fromEntries((Object.keys(form) as (keyof FormState)[]).filter((k) => form[k] !== loaded[k]).map((k) => [k, form[k]]));
    if (Object.keys(changes).length === 0) {
      if (npub) router.push(`/profile/${npub}`);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      // The user's kind 0, straight to the relays; the index service reads it a moment later
      const { event, platform } = await saveProfile(pubkey, changes);
      if (!platform.ok) throw new Error(ts('profileRelayRefused', { reason: platform.reason ?? '' }));
      updateProfile({ displayName: form.displayName || null, avatarUrl: form.avatarUrl || null, nip05: form.nip05 || null });
      setLoaded(form);
      setSaved(true);
      // The profile page is rendered from the read index: open it once the index has the new version
      await waitForIndex([event.id]);
      if (npub) router.push(`/profile/${npub}`);
    } catch (err) {
      if (err instanceof RelayQueryError) setError(ts('profileUnavailable'));
      else if (!signerToast(err)) setError(err instanceof Error ? err.message : 'Unknown error');
    } finally {
      setSaving(false);
    }
  };

  if (!pubkey) {
    return (
      <div className="max-w-(--content-max-width) mx-auto px-4 py-6">
        <p className="text-text-secondary text-sm">Please log in to edit your profile.</p>
      </div>
    );
  }

  return (
    <div className="max-w-(--content-max-width) mx-auto px-4 py-6">
      <div className="bg-bg-card border border-border rounded-xl p-6 max-w-140 mx-auto">
        <h1 className="font-display text-2xl font-bold text-text-primary mb-4">{tprofile('editProfile')}</h1>

        <form onSubmit={handleSubmit} className="flex flex-col gap-5">
          {/* Avatar upload */}
          <div className="flex flex-col items-center gap-3">
            <div className="relative">
              <Avatar src={avatarPreview ?? undefined} alt={form.displayName || 'Avatar'} size="xl" />
              <button
                type="button"
                className="absolute bottom-0 right-0 flex items-center justify-center rounded-full bg-primary text-white border-2 border-bg-card cursor-pointer transition-transform duration-150 hover:scale-110 disabled:opacity-50 size-8"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                aria-label="Change avatar"
              >
                {uploading ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleAvatarChange}
                aria-label="Upload avatar image"
              />
            </div>
            <p className="text-xs text-text-muted">Click the camera icon to change your avatar</p>
          </div>

          {/* Display name */}
          <div>
            <label className={LABEL_CLS} htmlFor="displayName">
              <User size={14} aria-hidden="true" /> Display Name
            </label>
            <input id="displayName" name="displayName" type="text" className={INPUT_CLS} value={form.displayName} onChange={handleChange} placeholder="Your name" maxLength={64} />
          </div>

          {/* Bio */}
          <div>
            <label className={LABEL_CLS} htmlFor="bio">
              <FileText size={14} aria-hidden="true" /> Bio
            </label>
            <textarea
              id="bio" name="bio"
              className={`${INPUT_CLS} resize-y min-h-20`}
              value={form.bio} onChange={handleChange}
              placeholder="Tell your story…" rows={3} maxLength={300}
            />
            <span className="text-xs text-text-muted text-right block mt-1">{form.bio.length}/300</span>
          </div>

          {/* Website */}
          <div>
            <label className={LABEL_CLS} htmlFor="website">
              <Link2 size={14} aria-hidden="true" /> Website
            </label>
            <input id="website" name="website" type="url" className={INPUT_CLS} value={form.website} onChange={handleChange} placeholder="https://yourwebsite.com" />
          </div>

          {/* NIP-05 */}
          <div>
            <label className={LABEL_CLS} htmlFor="nip05">
              <AtSign size={14} aria-hidden="true" /> NIP-05 Identifier
            </label>
            <input id="nip05" name="nip05" type="text" className={INPUT_CLS} value={form.nip05} onChange={handleChange} placeholder="you@yourdomain.com" />
            <span className="text-xs text-text-muted mt-1 block">Verifies your Nostr identity (requires server-side setup)</span>
          </div>

          {/* Error */}
          {error && (
            <div className="flex items-center gap-2 px-4 py-3 bg-[rgba(244,63,94,0.1)] border border-[rgba(244,63,94,0.3)] rounded-md text-sm text-rose-500" role="alert">
              <X size={14} /> {error}
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              className="px-5 py-2 rounded-md bg-transparent border border-border text-text-secondary text-sm font-medium cursor-pointer transition-colors duration-150 hover:bg-bg-card-hover hover:text-text-primary"
              onClick={() => router.back()}
            >
              Cancel
            </button>
            <button
              type="submit"
              className={`flex items-center gap-2 px-6 py-2 rounded-md text-sm font-semibold text-white cursor-pointer transition-all duration-150 disabled:opacity-50 disabled:cursor-not-allowed ${
                saved
                  ? 'bg-success shadow-[0_2px_8px_rgba(34,197,94,0.4)]'
                  : 'bg-linear-to-r from-primary to-secondary shadow-[0_2px_8px_rgba(108,99,255,0.3)] hover:brightness-110'
              }`}
              disabled={saving || uploading || loaded === null}
            >
              {saving ? (
                <><Loader2 size={14} className="animate-spin" /> Saving…</>
              ) : saved ? (
                <><Check size={14} /> Saved!</>
              ) : (
                'Save Profile'
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
