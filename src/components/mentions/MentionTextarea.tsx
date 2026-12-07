'use client';

/**
 * A textarea that offers people after `@`: typing `@` at the start
 * or after a non-word character opens a list (src/lib/mentions/compose.ts mentionQueryAt; not while
 * an input method is composing); ↑ ↓ choose, Enter or Tab picks, Esc closes. A pick writes `@name `
 * into the text and adds the person to `picked`; on publish the names still standing whole become
 * references (toEventContent). The list follows the ARIA pattern for an autocomplete textbox:
 * `aria-autocomplete`, `aria-controls` and `aria-activedescendant` on the textarea, a `listbox`.
 */
import { useCallback, useId, useRef, useState, type ChangeEvent, type KeyboardEvent, type RefObject, type TextareaHTMLAttributes } from 'react';
import { useTranslations } from 'next-intl';
import { Avatar } from '@/components/ui/Avatar/Avatar';
import { insertMention, mentionQueryAt, uniqueLabel, type MentionQuery, type PickedMention } from '@/lib/mentions/compose';
import { platformRelayUrl } from '@/lib/nostr/relay-list';
import { usePeopleSearch, type SuggestedPerson } from './usePeopleSearch';

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value' | 'onChange'> & {
  value: string;
  onValueChange: (value: string) => void;
  picked: readonly PickedMention[];
  onPickedChange: (picked: PickedMention[]) => void;
  /** false: no suggestions */
  mentionsEnabled: boolean;
  /** a comment's post: its thread comes first */
  postId?: string;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  /** classes of the wrapper (the textarea's own come with className) */
  wrapperClassName?: string;
};

/** A picked person as the composer keeps them */
export function pickedOf(person: SuggestedPerson, picked: readonly PickedMention[]): PickedMention {
  return {
    pubkey: person.pubkey,
    label: uniqueLabel(person.label, person.pubkey, person.npub, picked),
    relayHint: person.platformUser ? platformRelayUrl() : null,
  };
}

export function PersonRow({ person }: { person: SuggestedPerson }) {
  return (
    <>
      <Avatar src={person.avatarUrl} alt={person.label} size="xs" />
      <span className="flex flex-col min-w-0 text-left">
        <span className="text-sm text-text-primary truncate">{person.label}</span>
        <span className="text-xs text-text-muted truncate">{person.detail}</span>
      </span>
    </>
  );
}

export function MentionTextarea({
  value, onValueChange, picked, onPickedChange, mentionsEnabled, postId, textareaRef, wrapperClassName, onKeyDown, ...rest
}: Props) {
  const t = useTranslations('mentions');
  const ownRef = useRef<HTMLTextAreaElement | null>(null);
  const ref = textareaRef ?? ownRef;
  const listId = useId();
  const [query, setQuery] = useState<MentionQuery | null>(null);
  const [active, setActive] = useState(0);
  const composing = useRef(false);
  const { people, loading } = usePeopleSearch(query?.query ?? null, { postId, enabled: mentionsEnabled && query !== null });
  const open = mentionsEnabled && query !== null && (people.length > 0 || !loading);
  const optionId = (i: number) => `${listId}-o${i}`;

  const readQuery = useCallback((el: HTMLTextAreaElement) => {
    if (composing.current || !mentionsEnabled) return;
    const q = el.selectionStart === el.selectionEnd ? mentionQueryAt(el.value, el.selectionStart) : null;
    setQuery((old) => (old?.start === q?.start && old?.query === q?.query ? old : q));
    setActive(0);
  }, [mentionsEnabled]);

  const pick = (person: SuggestedPerson) => {
    const el = ref.current;
    if (!query || !el) return;
    const mention = pickedOf(person, picked);
    const { text, caret } = insertMention(value, query, mention.label);
    onValueChange(text);
    if (!picked.some((p) => p.pubkey === mention.pubkey && p.label === mention.label)) onPickedChange([...picked, mention]);
    setQuery(null);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (open && !e.nativeEvent.isComposing) {
      if (e.key === 'ArrowDown' && people.length > 0) {
        e.preventDefault();
        setActive((i) => (i + 1) % people.length);
        return;
      }
      if (e.key === 'ArrowUp' && people.length > 0) {
        e.preventDefault();
        setActive((i) => (i - 1 + people.length) % people.length);
        return;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && !e.metaKey && !e.ctrlKey && people[active]) {
        e.preventDefault();
        pick(people[active]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setQuery(null);
        return;
      }
    }
    onKeyDown?.(e);
  };

  return (
    <div className={`relative ${wrapperClassName ?? ''}`}>
      <textarea
        {...rest}
        ref={ref}
        value={value}
        onChange={(e: ChangeEvent<HTMLTextAreaElement>) => {
          onValueChange(e.target.value);
          readQuery(e.target);
        }}
        onKeyDown={handleKeyDown}
        onKeyUp={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') readQuery(e.currentTarget);
        }}
        onClick={(e) => readQuery(e.currentTarget)}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(e) => {
          composing.current = false;
          readQuery(e.currentTarget);
        }}
        onBlur={(e) => {
          setQuery(null);
          rest.onBlur?.(e);
        }}
        aria-autocomplete={mentionsEnabled ? 'list' : undefined}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && people[active] ? optionId(active) : undefined}
      />
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label={t('suggestionsLabel')}
          className="absolute inset-x-0 top-full mt-1 z-40 max-h-72 overflow-y-auto rounded-lg border border-border bg-bg-card shadow-lg py-1"
          data-testid="mention-suggestions"
        >
          {people.length === 0 ? (
            <li className="px-3 py-2 text-sm text-text-muted" role="presentation">{t('noMatch')}</li>
          ) : (
            people.map((person, i) => (
              <li
                key={person.pubkey}
                id={optionId(i)}
                role="option"
                aria-selected={i === active}
                className={`flex items-center gap-2 px-3 py-1.5 cursor-pointer ${i === active ? 'bg-surface' : 'hover:bg-surface'}`}
                // Keep the focus in the textarea, so its caret and blur do not close the list first
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(person)}
                onMouseEnter={() => setActive(i)}
                data-testid="mention-option"
              >
                <PersonRow person={person} />
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
