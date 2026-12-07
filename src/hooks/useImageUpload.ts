'use client';

/**
 * useImageUpload — handles client-side image selection, conversion, and upload
 *
 * Flow:
 * 1. User selects files via <input type="file"> or drag & drop
 * 2. Each file becomes a post image in the browser (static WebP, long edge <= 1600, <= 500 KB,
 *    no metadata; src/lib/storage/image-processor.ts). The servers only check, never convert
 * 3. POST to /api/upload → platform storage
 * 4. Returns the URLs for post creation
 */

import { useCallback, useState } from 'react';
import { useTranslations } from 'next-intl';
import { useUIStore } from '@/stores/uiStore';
import { useAuthStore } from '@/stores/authStore';
import { ImageProcessingError, processImage } from '@/lib/storage/image-processor';
import { IMAGE_MAX_PER_POST } from '@/lib/media/webp-check';
import type { DraftImage } from '@/lib/drafts/draft-store';
import type { PlacedPerson } from '@/lib/mentions/compose';

const MAX_IMAGES = IMAGE_MAX_PER_POST;

export interface UploadedImage {
  localUrl: string;      // local Object URL for preview
  file: File;            // compressed file
  altText: string;       // accessibility alt text
  blobUri?: string;      // filled after upload
  /** The people placed on it */
  people?: PlacedPerson[];
}

/** `img` with `people` on it (none: the field goes) */
function withPeople(img: UploadedImage, people: PlacedPerson[]): UploadedImage {
  const { people: _replaced, ...rest } = img;
  void _replaced;
  return people.length > 0 ? { ...rest, people } : rest;
}

export function useImageUpload() {
  const [images, setImages] = useState<UploadedImage[]>([]);
  const [uploading, setUploading] = useState(false);
  /** Files still being converted; the composer does not publish until this is 0 */
  const [processing, setProcessing] = useState(0);
  const { addToast } = useUIStore();
  const { pubkey } = useAuthStore();
  const t = useTranslations('post');

  const addImages = useCallback(
    async (files: FileList | File[]) => {
      const fileArr = Array.from(files);
      const remaining = MAX_IMAGES - images.length - processing;

      if (fileArr.length > remaining) addToast(t('imageErrors.tooMany', { max: MAX_IMAGES }), 'warning');
      const toAdd = fileArr.slice(0, Math.max(0, remaining));
      if (toAdd.length === 0) return;

      setProcessing((n) => n + toAdd.length);
      // One at a time, in order: each conversion holds a full-size bitmap. Each image shows as soon as it is ready
      for (const file of toAdd) {
        try {
          const { file: converted } = await processImage(file);
          const image: UploadedImage = { localUrl: URL.createObjectURL(converted), file: converted, altText: '' };
          setImages((prev) => [...prev, image].slice(0, MAX_IMAGES));
        } catch (err) {
          const code = err instanceof ImageProcessingError ? err.code : 'failed';
          addToast(t(`imageErrors.${code}`, { name: file.name }), 'error');
        } finally {
          setProcessing((n) => n - 1);
        }
      }
    },
    [images.length, processing, addToast, t],
  );

  const removeImage = useCallback((index: number) => {
    setImages((prev) => {
      const next = [...prev];
      URL.revokeObjectURL(next[index].localUrl);
      next.splice(index, 1);
      return next;
    });
  }, []);

  const updateAltText = useCallback((index: number, altText: string) => {
    setImages((prev) => prev.map((img, i) => (i === index ? { ...img, altText } : img)));
  }, []);

  /** The people on image `index` (none: the field goes) */
  const updatePeople = useCallback((index: number, people: PlacedPerson[]) => {
    setImages((prev) => prev.map((img, i) => (i === index ? withPeople(img, people) : img)));
  }, []);

  /** `pubkey` off every image */
  const removePersonEverywhere = useCallback((pubkey: string) => {
    setImages((prev) => prev.map((img) => {
      if (!img.people?.some((p) => p.pubkey === pubkey)) return img;
      return withPeople(img, img.people.filter((p) => p.pubkey !== pubkey));
    }));
  }, []);

  const reorderImages = useCallback((from: number, to: number) => {
    setImages((prev) => {
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }, []);

  /** Upload all images to Blossom and return URLs */
  const uploadAll = useCallback(async (): Promise<string[]> => {
    if (!images.length || !pubkey) return [];

    setUploading(true);
    try {
      const form = new FormData();
      form.append('pubkey', pubkey);
      images.forEach((img) => form.append('images', img.file));

      const res = await fetch('/api/upload', { method: 'POST', body: form });
      if (!res.ok) throw new Error('Upload failed');

      const data = await res.json() as { urls: string[] };
      const urls = data.urls;

      // Update images with returned URLs
      setImages((prev) =>
        prev.map((img, i) => ({ ...img, blobUri: urls[i] })),
      );

      return urls;
    } catch {
      addToast('Failed to upload images. Please try again.', 'error');
      return [];
    } finally {
      setUploading(false);
    }
  }, [images, pubkey, addToast]);

  const reset = useCallback(() => {
    images.forEach((img) => URL.revokeObjectURL(img.localUrl));
    setImages([]);
  }, [images]);

  /** Replace the selection with images from a saved draft (already compressed) */
  const restore = useCallback((saved: DraftImage[]) => {
    const next = saved.slice(0, MAX_IMAGES).map((img) => {
      const file = img.blob instanceof File ? img.blob : new File([img.blob], img.name, { type: img.type });
      return { localUrl: URL.createObjectURL(file), file, altText: img.altText, ...(img.people?.length ? { people: img.people } : {}) } satisfies UploadedImage;
    });
    setImages((prev) => {
      prev.forEach((img) => URL.revokeObjectURL(img.localUrl));
      return next;
    });
  }, []);

  return {
    images,
    uploading,
    processing,
    canAddMore: images.length + processing < MAX_IMAGES,
    addImages,
    removeImage,
    updateAltText,
    updatePeople,
    removePersonEverywhere,
    reorderImages,
    uploadAll,
    reset,
    restore,
  };
}
