'use client';

/**
 * Tagging people on one of the composer's images: the image shown whole; a click
 * where a person is opens the people search (the same as "Tag people"), and picking one puts their
 * name there (picking someone already on the image moves them). A name can be dragged to another
 * place or removed. Everyone on an image is a tagged person too (a `p` tag, counted in the
 * limit); publishing writes each place as `annotate-user` in that image's imeta, in whole pixels.
 * Keyboard users have the list under the image (remove), and "Tag people" for people not placed.
 */
import { useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { clampShare, placePerson, type PlacedPerson } from '@/lib/mentions/compose';
import { usePeopleSearch } from './usePeopleSearch';
import { PersonRow, pickedOf } from './MentionTextarea';

interface Props {
  /** 1-based, for the heading */
  n: number;
  src: string;
  alt: string;
  people: readonly PlacedPerson[];
  onChange: (people: PlacedPerson[]) => void;
  /** someone not yet named in the post may still be added */
  canAdd: (pubkey: string) => boolean;
  onClose: () => void;
}

export function ImagePeopleEditor({ n, src, alt, people, onChange, canAdd, onClose }: Props) {
  const t = useTranslations('mentions');
  const box = useRef<HTMLDivElement>(null);
  const [pending, setPending] = useState<{ fx: number; fy: number } | null>(null);
  const [q, setQ] = useState('');
  const [dragging, setDragging] = useState<string | null>(null);
  const inputId = useId();
  const { people: found, loading } = usePeopleSearch(pending ? q : null, { enabled: pending !== null });

  const shareAt = (clientX: number, clientY: number) => {
    const r = box.current?.getBoundingClientRect();
    if (!r || r.width === 0 || r.height === 0) return null;
    return { fx: clampShare((clientX - r.left) / r.width), fy: clampShare((clientY - r.top) / r.height) };
  };

  const startDrag = (e: PointerEvent<HTMLElement>, pubkey: string) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(pubkey);
  };
  const drag = (e: PointerEvent<HTMLElement>, person: PlacedPerson) => {
    if (dragging !== person.pubkey) return;
    const at = shareAt(e.clientX, e.clientY);
    if (at) onChange(placePerson(people, person, at.fx, at.fy));
  };
  const endDrag = (e: PointerEvent<HTMLElement>) => {
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    setDragging(null);
  };

  const closeSearch = () => {
    setPending(null);
    setQ('');
  };
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeSearch();
    }
  };
  const remove = (pubkey: string) => onChange(people.filter((p) => p.pubkey !== pubkey));

  return (
    <div className="rounded-lg border border-border bg-bg-card p-3 flex flex-col gap-2" data-testid="image-people-editor">
      <p className="text-sm font-medium text-text-primary">{t('imagePeopleTitle', { n })}</p>
      <p className="text-xs text-text-muted">{t('imagePeopleHint')}</p>
      <div
        ref={box}
        className="relative select-none cursor-crosshair"
        onClick={(e) => {
          const at = shareAt(e.clientX, e.clientY);
          if (at) setPending(at);
        }}
        data-testid="image-people-canvas"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={alt} draggable={false} className="block w-full h-auto rounded-md" />
        {people.map((p) => (
          <span
            key={p.pubkey}
            style={{ left: `${p.fx * 100}%`, top: `${p.fy * 100}%` }}
            className={`absolute -translate-x-1/2 translate-y-1 inline-flex items-center gap-1 max-w-40 rounded-md bg-[rgba(0,0,0,0.75)] px-2 py-1 text-xs text-white touch-none ${dragging === p.pubkey ? 'cursor-grabbing' : 'cursor-grab'}`}
            onPointerDown={(e) => startDrag(e, p.pubkey)}
            onPointerMove={(e) => drag(e, p)}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onClick={(e) => e.stopPropagation()}
            data-testid="image-people-marker"
          >
            <span className="truncate">{p.label}</span>
            <button
              type="button"
              className="inline-flex bg-transparent text-white/80 hover:text-white cursor-pointer"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                remove(p.pubkey);
              }}
              aria-label={t('removeFromImage', { name: p.label })}
            >
              <X size={12} aria-hidden="true" />
            </button>
          </span>
        ))}
        {pending && (
          <span
            style={{ left: `${pending.fx * 100}%`, top: `${pending.fy * 100}%` }}
            className="absolute -translate-1/2 size-4 rounded-full border-2 border-white bg-primary/70 pointer-events-none"
            aria-hidden="true"
          />
        )}
      </div>

      {pending && (
        <div className="flex flex-col gap-2" data-testid="image-people-search-panel">
          <label htmlFor={inputId} className="text-xs text-text-muted">{t('imagePeopleSearchLabel')}</label>
          <input
            id={inputId}
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={onSearchKey}
            placeholder={t('tagSearchPlaceholder')}
            className="w-full rounded-md border border-border bg-bg-input px-3 py-1.5 text-sm text-text-primary outline-none focus:border-border-focus"
            autoFocus
            data-testid="image-people-search"
          />
          <ul className="max-h-48 overflow-y-auto flex flex-col" aria-busy={loading}>
            {found.length === 0 && !loading ? (
              <li className="px-2 py-1.5 text-sm text-text-muted">{t('noMatch')}</li>
            ) : (
              found.map((person) => {
                const allowed = people.some((p) => p.pubkey === person.pubkey) || canAdd(person.pubkey);
                return (
                  <li key={person.pubkey}>
                    <button
                      type="button"
                      disabled={!allowed}
                      title={allowed ? undefined : t('full')}
                      className="flex items-center gap-2 w-full px-2 py-1.5 rounded-md bg-transparent hover:bg-surface disabled:opacity-50 cursor-pointer"
                      onClick={() => {
                        onChange(placePerson(people, pickedOf(person, people), pending.fx, pending.fy));
                        closeSearch();
                      }}
                      data-testid="image-people-option"
                    >
                      <PersonRow person={person} />
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}

      {people.length > 0 && (
        <ul className="flex flex-wrap gap-1.5 text-xs" aria-label={t('imagePeopleList', { n })}>
          {people.map((p) => (
            <li key={p.pubkey} className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-text-secondary">
              @{p.label}
              <button
                type="button"
                className="inline-flex bg-transparent text-text-muted hover:text-text-primary cursor-pointer"
                onClick={() => remove(p.pubkey)}
                aria-label={t('removeFromImage', { name: p.label })}
              >
                <X size={12} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex justify-end">
        <button type="button" className="text-sm text-primary bg-transparent hover:underline cursor-pointer" onClick={onClose} data-testid="image-people-done">
          {t('done')}
        </button>
      </div>
    </div>
  );
}
