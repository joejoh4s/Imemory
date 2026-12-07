'use client';

/**
 * The composer's "Tag people" search (tagged people get a `p` tag only, NIP-68)
 * and the list under the text of everyone the post or comment will notify, with how many of the
 * allowed number are used. Tagged people can be removed here; a mention goes when its `@name`
 * is edited out of the text.
 */
import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { UserPlus, X } from 'lucide-react';
import type { PickedMention } from '@/lib/mentions/compose';
import { usePeopleSearch } from './usePeopleSearch';
import { PersonRow, pickedOf } from './MentionTextarea';

export function TagPeoplePanel({
  tagged, onTaggedChange, full, onClose,
}: {
  tagged: readonly PickedMention[];
  onTaggedChange: (tagged: PickedMention[]) => void;
  /** no one more may be added */
  full: boolean;
  onClose: () => void;
}) {
  const t = useTranslations('mentions');
  const [q, setQ] = useState('');
  const inputId = useId();
  const { people, loading } = usePeopleSearch(q, { enabled: true });
  const shown = people.filter((p) => !tagged.some((x) => x.pubkey === p.pubkey));
  return (
    <div className="rounded-lg border border-border bg-bg-card p-3 flex flex-col gap-2" data-testid="tag-people-panel">
      <label htmlFor={inputId} className="text-xs text-text-muted">{t('tagSearchLabel')}</label>
      <input
        id={inputId}
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={t('tagSearchPlaceholder')}
        className="w-full rounded-md border border-border bg-bg-input px-3 py-1.5 text-sm text-text-primary outline-none focus:border-border-focus"
        autoFocus
        data-testid="tag-people-search"
      />
      {full && <p className="text-xs text-warning" role="status">{t('full')}</p>}
      <ul className="max-h-56 overflow-y-auto flex flex-col" aria-busy={loading}>
        {shown.length === 0 && !loading ? (
          <li className="px-2 py-1.5 text-sm text-text-muted">{t('noMatch')}</li>
        ) : (
          shown.map((person) => (
            <li key={person.pubkey}>
              <button
                type="button"
                disabled={full}
                className="flex items-center gap-2 w-full px-2 py-1.5 rounded-md bg-transparent hover:bg-surface disabled:opacity-50 cursor-pointer"
                onClick={() => onTaggedChange([...tagged, pickedOf(person, tagged)])}
                data-testid="tag-people-option"
              >
                <PersonRow person={person} />
              </button>
            </li>
          ))
        )}
      </ul>
      <div className="flex justify-end">
        <button type="button" className="text-sm text-primary bg-transparent hover:underline cursor-pointer" onClick={onClose}>
          {t('done')}
        </button>
      </div>
    </div>
  );
}

export function TagPeopleButton({ onClick, disabled, title }: { onClick: () => void; disabled?: boolean; title?: string }) {
  const t = useTranslations('mentions');
  return (
    <button
      type="button"
      className="flex items-center gap-2 text-sm text-text-muted cursor-pointer bg-transparent border-none transition-colors duration-150 hover:text-text-primary disabled:opacity-40 disabled:cursor-not-allowed"
      onClick={onClick}
      disabled={disabled}
      title={title}
      data-testid="tag-people-button"
    >
      <UserPlus size={18} aria-hidden="true" />
      <span>{t('tagPeople')}</span>
    </button>
  );
}

/** Everyone the post or comment will notify; tagged people (`removable`) have a remove button */
export function NotifiedPeople({
  people, removable, onRemove, max,
}: {
  people: readonly PickedMention[];
  removable: ReadonlySet<string>;
  onRemove: (pubkey: string) => void;
  max: number;
}) {
  const t = useTranslations('mentions');
  if (people.length === 0) return null;
  const over = people.length > max;
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs" data-testid="notified-people">
      <span className={over ? 'text-error' : 'text-text-muted'}>{t('willNotify', { count: people.length, max })}</span>
      {people.map((p) => (
        <span key={p.pubkey} className="inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-text-secondary" data-testid="notified-person">
          @{p.label}
          {removable.has(p.pubkey) && (
            <button
              type="button"
              className="inline-flex bg-transparent text-text-muted hover:text-text-primary cursor-pointer"
              onClick={() => onRemove(p.pubkey)}
              aria-label={t('remove', { name: p.label })}
            >
              <X size={12} aria-hidden="true" />
            </button>
          )}
        </span>
      ))}
    </div>
  );
}
