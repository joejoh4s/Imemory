'use client';

/**
 * ImageViewer — Full-screen lightbox for NIP-68 post images
 * - Shows all images (up to 9) with prev/next navigation
 * - Keyboard: ArrowLeft / ArrowRight / Escape
 * - Click outside or × to close
 */

import { useEffect, useCallback } from 'react';
import { X, ChevronLeft, ChevronRight } from 'lucide-react';
import { useUIStore } from '@/stores/uiStore';

// ── Tailwind class constants ───────────────────────────────────────────────────
const NAV_BTN =
  'absolute top-1/2 -translate-y-1/2 flex items-center justify-center w-11 h-11 rounded-full bg-[rgba(255,255,255,0.1)] text-white border-none cursor-pointer transition-colors duration-150 hover:bg-[rgba(255,255,255,0.2)] z-10';

export function ImageViewer() {
  const { imageViewerOpen, imageViewerImages, imageViewerIndex, closeImageViewer } = useUIStore();

  const prev = useCallback(() => {
    useUIStore.setState((s) => ({
      imageViewerIndex: (s.imageViewerIndex - 1 + s.imageViewerImages.length) % s.imageViewerImages.length,
    }));
  }, []);

  const next = useCallback(() => {
    useUIStore.setState((s) => ({
      imageViewerIndex: (s.imageViewerIndex + 1) % s.imageViewerImages.length,
    }));
  }, []);

  useEffect(() => {
    if (!imageViewerOpen) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeImageViewer();
      else if (e.key === 'ArrowLeft') prev();
      else if (e.key === 'ArrowRight') next();
    };
    document.addEventListener('keydown', handler);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handler);
      document.body.style.overflow = '';
    };
  }, [imageViewerOpen, closeImageViewer, prev, next]);

  if (!imageViewerOpen || imageViewerImages.length === 0) return null;

  const total = imageViewerImages.length;
  const currentIndex = imageViewerIndex;
  const src = imageViewerImages[currentIndex] ?? '';

  return (
    <div
      className="fixed inset-0 z-600 bg-[rgba(0,0,0,0.95)] flex items-center justify-center"
      onClick={closeImageViewer}
      role="dialog"
      aria-modal="true"
      aria-label="Image viewer"
    >
      {/* Close */}
      <button
        className="absolute top-4 right-4 flex items-center justify-center rounded-full bg-[rgba(255,255,255,0.1)] text-white border-none cursor-pointer hover:bg-[rgba(255,255,255,0.2)] transition-colors duration-150 z-10 size-10"
        onClick={closeImageViewer}
        aria-label="Close image viewer"
        type="button"
      >
        <X size={22} />
      </button>

      {/* Counter */}
      {total > 1 && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 text-white text-sm font-medium bg-[rgba(0,0,0,0.5)] px-3 py-1 rounded-full z-10" aria-live="polite">
          {currentIndex + 1} / {total}
        </div>
      )}

      {/* Prev */}
      {total > 1 && (
        <button className={`${NAV_BTN} left-4`} onClick={(e) => { e.stopPropagation(); prev(); }} aria-label="Previous image" type="button">
          <ChevronLeft size={28} />
        </button>
      )}

      {/* Image */}
      <div className="flex items-center justify-center max-w-[90vw] max-h-[85vh]" onClick={(e) => e.stopPropagation()}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          key={src}
          src={src}
          alt={`Image ${currentIndex + 1} of ${total}`}
          className="max-w-full max-h-[85vh] object-contain rounded-lg select-none"
          draggable={false}
        />
      </div>

      {/* Next */}
      {total > 1 && (
        <button className={`${NAV_BTN} right-4`} onClick={(e) => { e.stopPropagation(); next(); }} aria-label="Next image" type="button">
          <ChevronRight size={28} />
        </button>
      )}

      {/* Thumbnail strip for 3+ images */}
      {total > 2 && (
        <div
          className="absolute bottom-4 left-1/2 -translate-x-1/2 flex gap-2 z-10"
          onClick={(e) => e.stopPropagation()}
        >
          {imageViewerImages.map((url, i) => (
            <button
              key={url}
              type="button"
              className={`rounded-sm overflow-hidden cursor-pointer border-2 transition-all duration-150 size-12 ${
                i === currentIndex ? 'border-white scale-110' : 'border-transparent opacity-60 hover:opacity-80'
              }`}
              onClick={() => useUIStore.setState({ imageViewerIndex: i })}
              aria-label={`View image ${i + 1}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt="" className="object-cover size-full" draggable={false} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
