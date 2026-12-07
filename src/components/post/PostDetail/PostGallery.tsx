'use client';

/**
 * The images of the post page. Rendered on the server like any client component, so
 * the <img> elements are in the HTML: alt from imeta `alt` (else a description of the image),
 * width and height from imeta `dim` (no layout shift), and the first image loads first (LCP).
 * A click opens the image viewer.
 *
 * An image with people tagged on it has a "People" button that shows their
 * names where the post placed them (x / width, y / height of the image's `dim`). Only people whose
 * mention shows as a link get a label (one who took the tag off, blocks the author or cannot be
 * shown is not on the image; views.ts decides, and a tag the viewer just took off goes at once,
 * useShownMentions). The labels are for pointing; keyboards and screen readers have the list under
 * the images and the caption, so the labels are left out of the accessibility tree.
 */

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { UserRound } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { useUIStore } from '@/stores/uiStore';
import { useShownMentions } from '@/hooks/useShownMentions';
import type { ImagePerson, MentionViews } from '@/lib/mentions/rules';

export interface GalleryImage {
  url: string;
  alt: string;
  width?: number;
  height?: number;
  /** The people tagged on this image */
  people?: ImagePerson[];
}

/** A place as a share of the image, or null when it cannot be drawn (no size, outside) */
export function labelPlace(p: ImagePerson, width?: number, height?: number): { left: string; top: string } | null {
  if (!width || !height || p.x >= width || p.y >= height) return null;
  return { left: `${(p.x / width) * 100}%`, top: `${(p.y / height) * 100}%` };
}

export function PostGallery({
  images, viewLabels, postId, mentions,
}: {
  images: GalleryImage[];
  viewLabels: string[];
  /** The post, for a tag the viewer took off here */
  postId?: string;
  mentions?: MentionViews;
}) {
  const t = useTranslations('postPage');
  const { openImageViewer } = useUIStore();
  const views = useShownMentions(postId ?? '', mentions);
  const [showing, setShowing] = useState<ReadonlySet<number>>(new Set());
  const urls = images.map((img) => img.url);
  if (images.length === 0) return null;

  const toggle = (i: number) =>
    setShowing((old) => {
      const next = new Set(old);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  return (
    <div className="flex flex-col gap-1 rounded-lg overflow-hidden mb-3">
      {images.map((img, i) => {
        const people = (img.people ?? []).flatMap((p) => {
          const v = views?.[p.pubkey];
          const place = labelPlace(p, img.width, img.height);
          return v?.href && place ? [{ ...p, label: v.label, href: v.href, place }] : [];
        });
        const shown = showing.has(i);
        return (
          <div key={`${i}-${img.url}`} className="relative" data-testid="post-image">
            <button
              type="button"
              className="block w-full p-0 border-none bg-bg-card cursor-zoom-in"
              onClick={() => openImageViewer(urls, i)}
              aria-label={viewLabels[i]}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={urls[i]}
                alt={img.alt}
                width={img.width}
                height={img.height}
                className="block w-full h-auto"
                loading={i === 0 ? 'eager' : 'lazy'}
                fetchPriority={i === 0 ? 'high' : 'auto'}
                decoding={i === 0 ? 'sync' : 'async'}
              />
            </button>
            {people.length > 0 && (
              <>
                {shown && (
                  <div aria-hidden="true">
                    {people.map((p) => (
                      <Link
                        key={p.pubkey}
                        href={p.href}
                        tabIndex={-1}
                        style={p.place}
                        className="absolute -translate-x-1/2 translate-y-1 max-w-40 truncate rounded-md bg-[rgba(0,0,0,0.75)] px-2 py-1 text-xs text-white no-underline hover:bg-[rgba(0,0,0,0.9)]"
                        data-testid="image-person"
                      >
                        {p.label}
                      </Link>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => toggle(i)}
                  aria-pressed={shown}
                  aria-label={t(shown ? 'hideImagePeople' : 'showImagePeople', { count: people.length })}
                  title={t(shown ? 'hideImagePeople' : 'showImagePeople', { count: people.length })}
                  className="absolute bottom-2 left-2 flex items-center justify-center rounded-full bg-[rgba(0,0,0,0.65)] text-white size-8 cursor-pointer hover:bg-[rgba(0,0,0,0.85)]"
                  data-testid="image-people-button"
                >
                  <UserRound size={16} aria-hidden="true" />
                </button>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
