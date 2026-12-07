'use client';

import { useMemo, useRef, useState, useCallback, useEffect, type DragEvent, type ChangeEvent } from 'react';
import { useTranslations } from 'next-intl';
import { useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { Image as ImageIcon, X, UserPlus } from 'lucide-react';
import Image from 'next/image';
import { Modal } from '@/components/ui/Modal/Modal';
import { Button } from '@/components/ui/Button/Button';
import { Avatar } from '@/components/ui/Avatar/Avatar';
import { useImageUpload, type UploadedImage } from '@/hooks/useImageUpload';
import { useUIStore } from '@/stores/uiStore';
import { useAuthStore } from '@/stores/authStore';
import { queryKeys } from '@/lib/query/keys';
import { buildImagePostEvent } from '@/lib/nostr/events';
import { HASHTAG_MAX_CHARS, HASHTAGS_PER_POST, hashtagsOfCaption } from '@/lib/hashtags/rules';
import { signAndPublish, signEvent } from '@/lib/nostr/publish';
import { sendToTaggedPeople } from '@/lib/nostr/tagged-relays';
import { postFromOwnEvent, prependToTimeline } from '@/lib/nostr/own-post';
import { waitForIndex } from '@/lib/nostr/wait-for-index';
import type { FeedPage } from '@/types/nostr';
import { mirrorBlobs } from '@/lib/blossom/mirror';
import { mirrorsOf } from '@/lib/blossom/servers';
import { useBlossomServers } from '@/hooks/useBlossomServers';
import { useSignerErrorToast } from '@/hooks/useSignerErrorToast';
import { ensurePostImage, ImageProcessingError, makeThumbnail, type ProcessedImage } from '@/lib/storage/image-processor';
import { IMAGE_MIME } from '@/lib/media/webp-check';
import { MentionTextarea } from '@/components/mentions/MentionTextarea';
import { NotifiedPeople, TagPeopleButton, TagPeoplePanel } from '@/components/mentions/PeoplePicker';
import { ImagePeopleEditor } from '@/components/mentions/ImagePeopleEditor';
import { peopleOf, peopleOnImages, toEventContent, type PickedMention } from '@/lib/mentions/compose';
import { CAPTION_MAX_CHARS, CAPTION_STORED_CHARS, MENTIONS_PER_POST, containsSecretKey, pixelPlace, shortNpub, textLength } from '@/lib/mentions/rules';
import {
  deleteDraft,
  loadDraft,
  saveDraft,
  type DraftContent,
  type DraftImage,
} from '@/lib/drafts/draft-store';

/** Characters (code points) on screen; a mention counts as its `@name` */
const MAX_CHARS = CAPTION_MAX_CHARS;
const WARN_THRESHOLD = 0.8;
/** Typing pauses this long before the draft is written to IndexedDB */
const DRAFT_SAVE_DELAY_MS = 400;

const toDraftImages = (images: UploadedImage[]): DraftImage[] =>
  images.map((img) => ({ blob: img.file, name: img.file.name, type: img.file.type, altText: img.altText, ...(img.people?.length ? { people: img.people } : {}) }));

/** The mention fields of a draft, left out when empty */
const draftPeople = (mentions: PickedMention[], tagged: PickedMention[]) => ({
  ...(mentions.length > 0 ? { mentions } : {}),
  ...(tagged.length > 0 ? { tagged } : {}),
});

/** An image's placed people in whole pixels (none without its size; never the author) */
function placesOn(people: UploadedImage['people'], width: number | undefined, height: number | undefined, author: string) {
  if (!people?.length || !width || !height) return undefined;
  return people.filter((p) => p.pubkey !== author).map((p) => ({ pubkey: p.pubkey, ...pixelPlace(p.fx, p.fy, width, height) }));
}

// ── Image grid column mapping ──────────────────────────────────────────────────
const GRID_COLS: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-2',
  4: 'grid-cols-2',
};

/**
 * The composer is a draft: its text and images are kept in this browser's IndexedDB, so closing it
 * or reloading the page keeps them. "Publish" and "Delete draft" empty it; signing out deletes it.
 * AppShell remounts it per signed-in pubkey.
 *
 * Mentions and tagged people: `@` in the caption offers people (MentionTextarea); "Tag people"
 * adds people named in a `p` tag only. Under the text, everyone the post will notify (at most
 * MENTIONS_PER_POST). A caption holding a secret key is never published. Each preview has "Tag
 * people on this image" (ImagePeopleEditor); the people placed are tagged people too, and the
 * image's imeta gets their places in whole pixels.
 */
export function CreatePost() {
  const t = useTranslations();
  const queryClient = useQueryClient();
  const { createPostOpen, setCreatePostOpen, addToast } = useUIStore();
  const { pubkey, npub, displayName, avatarUrl, nip05 } = useAuthStore();
  const signerToast = useSignerErrorToast();

  const { images, processing, canAddMore, addImages, removeImage, updateAltText, updatePeople, removePersonEverywhere, reset, restore } = useImageUpload();
  // Fetched when the composer opens, so publishing does not wait for the relays
  const { data: blossomServers } = useBlossomServers(pubkey, createPostOpen);

  const [text, setText] = useState('');
  /** The people picked after `@` (their `@name` stands in the text) and the tagged people */
  const [picked, setPicked] = useState<PickedMention[]>([]);
  const [tagged, setTagged] = useState<PickedMention[]>([]);
  const [tagging, setTagging] = useState(false);
  /** The image whose people are being placed */
  const [editingImage, setEditingImage] = useState<number | null>(null);
  const editing = editingImage !== null && images[editingImage] ? editingImage : null;
  /** The stored draft has been read: saving before that would overwrite it with an empty one */
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const charCount = textLength(text);
  const charRatio = charCount / MAX_CHARS;
  const isOverLimit = charCount > MAX_CHARS;
  const isEmpty = !text.trim() && images.length === 0;
  // #hashtags past the tenth, too long or digits only are not written into `t` tags
  const hashtagNotes = useMemo(() => hashtagsOfCaption(text), [text]);
  // A post is a NIP-68 kind 20, which needs an image; text-only posts (kind 1) are deferred
  const hasImage = images.length > 0;
  // The people placed on the images, tagged people too
  const onImages = useMemo(() => peopleOnImages(images), [images]);
  // Everyone the post will name, caption mentions first, then the tagged people
  const notified = useMemo(() => {
    const { mentions } = toEventContent(text, picked);
    const { people } = peopleOf(20, pubkey ?? '', mentions, [...tagged, ...onImages]);
    const label = (pk: string) => [...picked, ...tagged, ...onImages].find((p) => p.pubkey === pk)?.label ?? shortNpub(pk);
    return people.map((p) => ({ pubkey: p.pubkey, label: label(p.pubkey), relayHint: p.relayHint }));
  }, [text, picked, tagged, onImages, pubkey]);
  const tooManyPeople = notified.length > MENTIONS_PER_POST;
  const canAddPerson = useCallback(
    (pk: string) => pk !== pubkey && (notified.some((p) => p.pubkey === pk) || notified.length < MENTIONS_PER_POST),
    [notified, pubkey],
  );

  const applyDraft = useCallback((d: DraftContent | null) => {
    setText(d?.text ?? '');
    setPicked(d?.mentions ?? []);
    setTagged(d?.tagged ?? []);
    restore(d?.images ?? []);
  }, [restore]);

  // Restore the stored draft once per signed-in user
  useEffect(() => {
    if (!pubkey) return;
    let cancelled = false;
    loadDraft(pubkey).then((d) => {
      if (cancelled) return;
      if (d) applyDraft(d);
      setDraftLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [pubkey, applyDraft]);

  // Keep the stored draft in step with the composer (not while publishing)
  useEffect(() => {
    if (!pubkey || !draftLoaded || publishing) return;
    const draft: DraftContent = { text, images: toDraftImages(images), ...draftPeople(picked, tagged) };
    const timer = setTimeout(() => void saveDraft(pubkey, draft), DRAFT_SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [pubkey, draftLoaded, publishing, text, images, picked, tagged]);

  // Closing keeps the draft
  const handleClose = useCallback(() => {
    if (publishing) return;
    setCreatePostOpen(false);
    if (pubkey && draftLoaded) {
      void saveDraft(pubkey, { text, images: toDraftImages(images), ...draftPeople(picked, tagged) });
    }
  }, [publishing, setCreatePostOpen, pubkey, draftLoaded, text, images, picked, tagged]);

  const clearComposer = useCallback(() => {
    setText('');
    setPicked([]);
    setTagged([]);
    setTagging(false);
    setEditingImage(null);
    reset();
    if (pubkey) void deleteDraft(pubkey);
  }, [reset, pubkey]);

  const handleDeleteDraft = useCallback(() => {
    if (publishing || isEmpty) return;
    if (!window.confirm(t('post.draft.deleteConfirm'))) return;
    clearComposer();
  }, [publishing, isEmpty, clearComposer, t]);

  const handleFileChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => { if (e.target.files) addImages(e.target.files); e.target.value = ''; },
    [addImages],
  );

  const handleDrop = useCallback(
    (e: DragEvent<HTMLDivElement>) => { e.preventDefault(); setDragging(false); if (e.dataTransfer.files) addImages(e.dataTransfer.files); },
    [addImages],
  );

  const handlePublish = useCallback(async () => {
    if (!hasImage || isOverLimit || publishing || processing > 0 || !pubkey) return;
    // A secret key is never published
    if (containsSecretKey(text)) {
      addToast(t('mentions.secretKey'), 'error', 8000);
      return;
    }
    // The caption's mentions as references, and everyone the post names
    const caption = toEventContent(text.trim(), picked);
    const people = peopleOf(20, pubkey, caption.mentions, [...tagged, ...onImages]);
    if (people.tooMany) {
      addToast(t('mentions.tooMany', { max: MENTIONS_PER_POST }), 'error');
      return;
    }
    if (textLength(caption.content) > CAPTION_STORED_CHARS) {
      addToast(t('mentions.tooLong'), 'error');
      return;
    }
    setPublishing(true);
    try {
      // Restored drafts' images may predate the image rules
      const ready: ProcessedImage[] = [];
      for (const img of images) {
        try {
          ready.push(await ensurePostImage(img.file));
        } catch (err) {
          const code = err instanceof ImageProcessingError ? err.code : 'failed';
          addToast(t(`post.imageErrors.${code}`, { name: img.file.name }), 'error');
          return;
        }
      }
      // Grid thumbnails; a post goes out without one rather than not at all
      const thumbs = await Promise.all(ready.map((r) => makeThumbnail(r.file).catch(() => null)));
      const form = new FormData();
      form.append('pubkey', pubkey);
      ready.forEach((r) => form.append('images', r.file));
      // Thumbnails are matched by position, so they stop at the first image without one
      for (const th of thumbs) {
        if (!th) break;
        form.append('thumbs', th.file);
      }
      const uploadRes = await fetch('/api/upload', { method: 'POST', body: form });
      if (!uploadRes.ok) {
        const err = await uploadRes.json() as { error?: string; code?: string };
        const known = err.code === 'storage_quota_exceeded' || err.code === 'upload_rate_limited';
        addToast(known ? t(`post.storage.${err.code}`) : (err.error ?? 'Failed to upload images'), 'error');
        return;
      }
      const uploadData = await uploadRes.json() as {
        urls: string[]; hashes: string[]; mimeTypes: string[]; sizes?: number[]; thumbUrls?: string[];
        quota?: { usedBytes: number; limitBytes: number; warn: boolean };
      };
      const imageUrls = uploadData.urls;
      const imageHashes = uploadData.hashes;
      const imageMimeTypes = uploadData.mimeTypes;
      const thumbUrls = uploadData.thumbUrls ?? [];
      if (uploadData.quota?.warn) {
        addToast(t('post.storage.nearLimit', { percent: Math.round((uploadData.quota.usedBytes / uploadData.quota.limitBytes) * 100) }), 'warning');
      }

      // Copies on the user's own Blossom servers become imeta fallbacks. The user signs one
      // authorization for all of them (plus one per image a server refused, for servers that read
      // only the first `x`); refusing it or a failing mirror never stops the post
      let fallbacks: Record<string, string[]> = {};
      const mirrors = mirrorsOf(blossomServers ?? []);
      if (mirrors.length > 0) {
        try {
          const outcome = await mirrorBlobs(imageHashes.map((sha256, i) => ({ sha256, url: imageUrls[i]! })), mirrors, { sign: signEvent });
          fallbacks = outcome.fallbacks;
          if (outcome.failed.length > 0) {
            console.warn('[CreatePost] mirrors failed:', outcome.failed);
            addToast(t('post.mirror.partial', { failed: outcome.failed.length, total: mirrors.length * imageHashes.length }), 'warning');
          }
        } catch (err) {
          console.warn('[CreatePost] mirroring skipped:', err);
          addToast(t('post.mirror.skipped'), 'warning');
        }
      }

      const imageMetas = imageUrls.map((url, i) => ({
        url, mimeType: imageMimeTypes[i] ?? IMAGE_MIME, sha256: imageHashes[i] ?? '',
        alt: images[i]?.altText || undefined,
        width: ready[i]?.width, height: ready[i]?.height,
        thumb: thumbUrls[i] || undefined,
        fallbacks: fallbacks[imageHashes[i] ?? ''],
        // The people placed on it, in whole pixels of the image as uploaded
        people: placesOn(images[i]?.people, ready[i]?.width, ready[i]?.height, pubkey),
      }));
      if (imageMetas.length === 0) {
        addToast(t('post.postFailed'), 'error');
        return;
      }

      const template = buildImagePostEvent({ images: imageMetas, content: caption.content, mentions: people.people });
      // Throws SignerError when the signer refuses or times out; the
      // composer stays open so the user can publish again
      const { event, published: relayPublished, platform } = await signAndPublish(template);
      const nostrEventId = event.id;
      // The platform relay stores the post for the read index; without it the post is not
      // published here, and the composer stays open for a retry
      if (!platform.ok) {
        console.warn('[CreatePost] the platform relay refused the post:', platform.reason);
        addToast(t('post.relayRejected'), 'error');
        return;
      }
      // Also to the read relays of the tagged people who are not platform users (not waited for)
      void sendToTaggedPeople(event);

      // The relay stored it; the index service shows it on the server a moment later. Until then
      // the timeline shows it from the signed event
      const shown = postFromOwnEvent(event, { displayName, avatarUrl, nip05 });
      if (shown) queryClient.setQueryData<InfiniteData<FeedPage>>(queryKeys.timelineInfinite(), (old) => prependToTimeline(old, shown));
      // Reload the timeline once the server has the post; while the index service is behind the
      // post stays as shown (a reload would drop it until the index has it)
      void waitForIndex([nostrEventId]).then((indexed) => {
        if (indexed) void queryClient.invalidateQueries({ queryKey: queryKeys.timelineInfinite() });
      });

      addToast(
        relayPublished > 0
          ? `${t('post.published')} (${relayPublished} relays)`
          : t('post.published'),
        'success',
      );
      clearComposer();
      setCreatePostOpen(false);
    } catch (err) {
      console.error('[CreatePost] publish error:', err);
      if (!signerToast(err)) addToast(t('post.postFailed'), 'error');
    } finally {
      setPublishing(false);
    }
  }, [hasImage, isOverLimit, publishing, processing, pubkey, displayName, avatarUrl, nip05, images, text, picked, tagged, onImages, blossomServers, queryClient, addToast, signerToast, t, clearComposer, setCreatePostOpen]);

  const gridColsCls = GRID_COLS[Math.min(images.length, 4)] ?? 'grid-cols-2';

  return (
    <Modal
      open={createPostOpen}
      onClose={handleClose}
      title={t('post.create')}
      footer={
        <>
          <span style={{ flex: 1 }} />
          {!isEmpty && (
            <Button variant="secondary" onClick={handleDeleteDraft} disabled={publishing} size="sm">
              {t('post.draft.delete')}
            </Button>
          )}
          <Button onClick={handlePublish} loading={publishing} disabled={!hasImage || isOverLimit || tooManyPeople || processing > 0} size="sm">
            {t('post.publish')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 overflow-y-auto max-h-[calc(100vh-18rem)] pr-1">
        {/* Composer row */}
        <div className="flex items-start gap-3">
          <Avatar alt={npub?.slice(0, 12) ?? 'User'} size="sm" />
          <MentionTextarea
            wrapperClassName="flex-1"
            className="w-full bg-transparent border-none outline-none text-text-primary text-base leading-relaxed placeholder:text-text-muted resize-none min-h-20 font-sans disabled:opacity-50"
            placeholder={t('post.createPlaceholder')}
            value={text}
            onValueChange={setText}
            picked={picked}
            onPickedChange={setPicked}
            mentionsEnabled
            maxLength={MAX_CHARS * 2}
            aria-label={t('post.createPlaceholder')}
            aria-describedby={hashtagNotes.tooMany + hashtagNotes.invalid > 0 ? 'create-post-hashtags' : undefined}
            disabled={publishing}
          />
        </div>
        <NotifiedPeople
          people={notified}
          removable={new Set([...tagged, ...onImages].map((p) => p.pubkey))}
          onRemove={(pk) => {
            setTagged((old) => old.filter((p) => p.pubkey !== pk));
            removePersonEverywhere(pk);
          }}
          max={MENTIONS_PER_POST}
        />
        {tagging && (
          <TagPeoplePanel
            tagged={tagged}
            onTaggedChange={setTagged}
            full={notified.length >= MENTIONS_PER_POST}
            onClose={() => setTagging(false)}
          />
        )}
        {hashtagNotes.tooMany + hashtagNotes.invalid > 0 && (
          <p id="create-post-hashtags" className="text-xs text-text-muted" role="status">
            {hashtagNotes.tooMany > 0 && t('post.hashtags.tooMany', { max: HASHTAGS_PER_POST })}
            {hashtagNotes.tooMany > 0 && hashtagNotes.invalid > 0 && ' '}
            {hashtagNotes.invalid > 0 && t('post.hashtags.invalid', { max: HASHTAG_MAX_CHARS })}
          </p>
        )}

        {/* Image previews */}
        {images.length > 0 && (
          <div className={`grid gap-1.5 ${gridColsCls}`}>
            {images.map((img, i) => (
              <div key={img.localUrl} className={`relative rounded-md overflow-hidden bg-bg-card aspect-square ${images.length === 3 && i === 0 ? 'col-span-2' : ''}`}>
                <Image src={img.localUrl} alt={img.altText || t('post.altPlaceholder')} fill className="object-cover" unoptimized />
                <div className="absolute top-1.5 right-1.5 flex gap-1">
                  <button
                    className="flex items-center justify-center gap-0.5 rounded-full bg-[rgba(0,0,0,0.65)] text-white cursor-pointer hover:bg-[rgba(0,0,0,0.85)] transition-colors duration-150 h-6 min-w-6 px-1 text-[10px] disabled:opacity-40 disabled:cursor-not-allowed"
                    onClick={() => setEditingImage(editing === i ? null : i)}
                    disabled={publishing}
                    aria-label={t('mentions.tagOnImage', { n: i + 1 })}
                    aria-pressed={editing === i}
                    title={t('mentions.tagOnImage', { n: i + 1 })}
                    type="button"
                    data-testid="tag-on-image-button"
                  >
                    <UserPlus size={12} aria-hidden="true" />
                    {img.people?.length ? <span>{img.people.length}</span> : null}
                  </button>
                  <button
                    className="flex items-center justify-center rounded-full bg-[rgba(0,0,0,0.65)] text-white cursor-pointer hover:bg-[rgba(0,0,0,0.85)] transition-colors duration-150 size-6"
                    onClick={() => {
                      removeImage(i);
                      // The open editor stays on its own image: gone with it, or one place up
                      setEditingImage((e) => (e === null || e === i ? null : e > i ? e - 1 : e));
                    }}
                    aria-label={`Remove image ${i + 1}`}
                    type="button"
                  >
                    <X size={12} />
                  </button>
                </div>
                <input
                  className="absolute bottom-0 bg-[rgba(0,0,0,0.6)] text-white text-xs placeholder:text-[rgba(255,255,255,0.5)] px-2 py-1.5 border-none outline-none inset-x-0"
                  placeholder={t('post.altPlaceholder')}
                  value={img.altText}
                  onChange={(e) => updateAltText(i, e.target.value)}
                  aria-label={`Alt text for image ${i + 1}`}
                  maxLength={300}
                />
              </div>
            ))}
          </div>
        )}

        {editing !== null && images[editing] && (
          <ImagePeopleEditor
            key={images[editing].localUrl}
            n={editing + 1}
            src={images[editing].localUrl}
            alt={images[editing].altText || t('post.altPlaceholder')}
            people={images[editing].people ?? []}
            onChange={(people) => updatePeople(editing, people)}
            canAdd={canAddPerson}
            onClose={() => setEditingImage(null)}
          />
        )}

        {/* Drop zone */}
        {images.length === 0 && canAddMore && (
          <div
            className={`flex items-center justify-center rounded-lg border-2 border-dashed min-h-25 cursor-pointer transition-colors duration-150 ${
              dragging ? 'border-primary bg-[rgba(108,99,255,0.1)]' : 'border-border hover:border-border-hover hover:bg-bg-card'
            }`}
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            role="button"
            tabIndex={0}
            aria-label={t('post.dragDrop')}
            onKeyDown={(e) => e.key === 'Enter' && fileInputRef.current?.click()}
          >
            <p className="text-sm text-text-muted text-center select-none">
              {t('post.dragDrop')} · {t('post.orClick')}
              <br />
              <span data-testid="image-required-hint">{t('post.imageRequired')}</span>
            </p>
          </div>
        )}

        {/* Hidden file input */}
        <input ref={fileInputRef} type="file" accept="image/*" multiple hidden onChange={handleFileChange} aria-hidden="true" />

        {/* Toolbar */}
        <div className="flex items-center gap-3 pt-2 border-t border-border">
          <button
            className="flex items-center gap-2 text-sm text-text-muted cursor-pointer bg-transparent border-none transition-colors duration-150 hover:text-text-primary disabled:opacity-40 disabled:cursor-not-allowed"
            onClick={() => fileInputRef.current?.click()}
            disabled={!canAddMore || publishing}
            type="button"
            aria-label={t('post.addImages')}
            title={canAddMore ? t('post.addImages') : t('post.addImagesHint')}
          >
            <ImageIcon size={18} aria-hidden="true" />
            <span>{t('post.addImages')}</span>
          </button>

          <TagPeopleButton onClick={() => setTagging((v) => !v)} disabled={publishing} />

          {processing > 0 && (
            <span className="text-xs text-text-muted" role="status" data-testid="image-processing">{t('post.imageProcessing')}</span>
          )}

          {!isEmpty && (
            <span className="text-xs text-text-muted" data-testid="draft-saved-hint">{t('post.draft.savedHint')}</span>
          )}

          <span
            className={`ml-auto text-xs font-mono tabular-nums ${
              charRatio >= 1 ? 'text-error' : charRatio >= WARN_THRESHOLD ? 'text-warning' : 'text-text-muted'
            }`}
            aria-live="polite"
          >
            {charCount}/{MAX_CHARS}
          </span>
        </div>
      </div>
    </Modal>
  );
}
