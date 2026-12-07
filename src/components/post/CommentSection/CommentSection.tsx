'use client';

/**
 * CommentSection — NIP-22 threaded comments on a post
 * - The post page renders the thread on the server (`initialComments`), so it is in the HTML
 * - Authenticated users publish NIP-22 kind 1111 to the relays; the signed event is indexed
 * - Authors delete their own comments (the user's NIP-09 kind:5; the route soft-deletes). A deleted
 *   comment with replies stays as a placeholder, without one it disappears (src/lib/comments/thread.ts)
 * - Comments the viewer muted (the account, a word, a hashtag) follow the same rule once the
 *   mute list is loaded: a placeholder with "Show" while a reply sits under it, else nothing
 * - Blocks: the server leaves out comments a block hides (a placeholder "not shown" while a
 *   reply sits under it); an account the viewer blocks on this page is hidden at once the same way,
 *   with no "Show"
 * - Mentions: `@` in the box offers people, this thread's first; a comment names at most
 *   MENTIONS_PER_COMMENT; the text shows mentions as the server's views say (src/lib/mentions/views.ts)
 */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { nip19 } from 'nostr-tools';
import { useTranslations } from 'next-intl';
import { Send, Loader2, MessageCircle, LogIn, Trash2, MoreHorizontal, VolumeX, EyeOff } from 'lucide-react';
import Image from 'next/image';
import { Avatar } from '@/components/ui/Avatar/Avatar';
import { Link } from '@/i18n/navigation';
import { useAuthStore } from '@/stores/authStore';
import { useUIStore } from '@/stores/uiStore';
import { COMMENT_KIND, publishComment, publishDeletion } from '@/lib/nostr/interactions';
import { useSignerErrorToast } from '@/hooks/useSignerErrorToast';
import { useViewerPubkey } from '@/hooks/useViewerPubkey';
import { placeholderIds, threadChildren, visibleThread } from '@/lib/comments/thread';
import { useMuteFilter } from '@/hooks/useMuteFilter';
import { MuteMenuItems } from '@/components/mute/MuteMenuItems';
import { BlockMenuItems, useBlockMenu } from '@/components/block/BlockMenuItems';
import { MentionText } from '@/components/post/Caption/Caption';
import { MentionTextarea } from '@/components/mentions/MentionTextarea';
import { NotifiedPeople } from '@/components/mentions/PeoplePicker';
import { RemoveTagMenuItem } from '@/components/mentions/RemoveTagMenuItem';
import { useShownMentions } from '@/hooks/useShownMentions';
import { peopleOf, toEventContent, type PickedMention } from '@/lib/mentions/compose';
import { COMMENT_MAX_CHARS, COMMENT_STORED_CHARS, MENTIONS_PER_COMMENT, containsSecretKey, referencedPubkeys, shortNpub as shortKey, textLength, type MentionViews } from '@/lib/mentions/rules';

/** A comment as the thread query returns it (src/lib/db/queries/comments.ts) */
export interface CommentSectionComment {
  id: string;
  pubkey: string | null;
  content: string | null;
  replyToId: string | null;
  createdAt: Date | string;
  deleted: boolean;
  /** left out because of a block: the placeholder says only that it is not shown */
  hidden?: boolean;
  authorName: string | null;
  authorNpub: string | null;
  authorAvatar: string | null;
  /** How the comment's mentions show */
  mentions?: MentionViews;
}

interface CommentSectionProps {
  postId: string;       // Nostr event id
  postPubkey: string;   // Author pubkey (hex)
  initialComments: CommentSectionComment[];
  /** Why the thread takes no new comments: the post was deleted by its author, or it is not indexed yet */
  readOnly?: 'deleted' | 'relay' | null;
}

interface ThreadItem {
  id: string;
  pubkey: string | null;
  content: string | null;
  replyToId: string | null;
  createdAt: number; // unix ts
  deleted: boolean;
  hidden?: boolean;
  authorName?: string;
  authorNpub?: string;
  authorAvatar?: string;
  mentions?: MentionViews;
}

const READ_ONLY_TEXT = { deleted: 'readOnlyDeleted', relay: 'readOnlyRelay' } as const;

/** Nested replies are indented up to this depth */
const MAX_INDENT = 3;

function toItem(c: CommentSectionComment): ThreadItem {
  return {
    id: c.id,
    pubkey: c.pubkey,
    content: c.content,
    replyToId: c.replyToId,
    createdAt: Math.floor(new Date(c.createdAt).getTime() / 1000),
    deleted: c.deleted,
    hidden: c.hidden ?? false,
    authorName: c.authorName ?? undefined,
    authorNpub: c.authorNpub ?? undefined,
    authorAvatar: c.authorAvatar ?? undefined,
    mentions: c.mentions,
  };
}

function timeAgo(ts: number): string {
  const diff = Math.floor(Date.now() / 1000) - ts;
  if (diff < 60) return `${diff}s`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  return `${Math.floor(diff / 86400)}d`;
}

function shortNpub(hex: string): string {
  try {
    const encoded = nip19.npubEncode(hex);
    return `${encoded.slice(0, 10)}…${encoded.slice(-4)}`;
  } catch {
    return `${hex.slice(0, 10)}…`;
  }
}

/** The place of a deleted comment that has replies (hidden: a block leaves it out, without saying whose) */
function CommentPlaceholder({ hidden = false }: { hidden?: boolean }) {
  const t = useTranslations('comments');
  return (
    <div
      className="flex items-center gap-2 rounded-md border border-dashed border-border bg-surface/30 px-3 py-2 text-sm text-text-muted"
      role="note"
      data-testid={hidden ? 'comment-not-shown' : undefined}
    >
      {hidden ? <EyeOff size={13} className="shrink-0 opacity-60" aria-hidden="true" /> : <Trash2 size={13} className="shrink-0 opacity-60" aria-hidden="true" />}
      {hidden ? t('notShown') : t('deleted')}
    </div>
  );
}

/** The place of a muted comment that has replies: shown on a click */
function MutedPlaceholder({ onShow }: { onShow: () => void }) {
  const t = useTranslations('mutes');
  return (
    <div className="flex items-center gap-2 rounded-md border border-dashed border-border bg-surface/30 px-3 py-2 text-sm text-text-muted" role="note" data-testid="comment-muted">
      <VolumeX size={13} className="shrink-0 opacity-60" aria-hidden="true" />
      {t('hiddenComment')}
      <button type="button" className="ml-auto text-xs text-primary hover:underline bg-transparent" onClick={onShow}>
        {t('show')}
      </button>
    </div>
  );
}

/** Comment item: a delete menu for its author, mute and block for everyone else */
function CommentItem({
  comment,
  viewerPubkey,
  onDeleted,
}: {
  comment: ThreadItem;
  viewerPubkey: string | null;
  onDeleted: (id: string) => void;
}) {
  const t = useTranslations('comments');
  const { addToast } = useUIStore();
  const signerToast = useSignerErrorToast();
  const [showMenu, setShowMenu] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const isAuthor = viewerPubkey !== null && viewerPubkey === comment.pubkey;
  const authorName = comment.authorName ?? (comment.pubkey ? shortNpub(comment.pubkey) : '');
  const blockMenu = useBlockMenu({ target: comment.pubkey ?? '', name: authorName });
  const mentions = useShownMentions(comment.id, comment.mentions);

  useEffect(() => {
    if (!showMenu) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setShowMenu(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showMenu]);

  const handleDelete = useCallback(async () => {
    if (!isAuthor || deleting) return;
    setConfirmDelete(false);
    setDeleting(true);
    try {
      // The user's kind:5, straight to the relays; the platform relay does the deletion
      const { platform } = await publishDeletion([comment.id], { kinds: [COMMENT_KIND], reason: 'comment deleted', named: referencedPubkeys(comment.content ?? '') });
      if (platform.ok) {
        onDeleted(comment.id);
        addToast(t('deletedToast'), 'success');
      } else {
        console.error('[CommentItem] the platform relay refused the deletion:', platform.reason);
        addToast(`${t('deleteFailed')}: ${platform.reason ?? ''}`, 'error');
      }
    } catch (err) {
      console.error('[CommentItem] delete error:', err);
      if (!signerToast(err)) addToast(t('deleteFailed'), 'error');
    } finally {
      setDeleting(false);
    }
  }, [isAuthor, deleting, comment.id, comment.content, onDeleted, addToast, signerToast, t]);

  if (comment.deleted) return <CommentPlaceholder hidden={comment.hidden} />;

  return (
    <div id={`comment-${comment.id}`} className="flex items-start gap-3 scroll-mt-6">
      <div className="shrink-0">
        {comment.authorAvatar ? (
          <div className="rounded-full overflow-hidden ring-2 ring-border size-8">
            <Image src={comment.authorAvatar} alt="" width={32} height={32} className="object-cover size-full" unoptimized />
          </div>
        ) : (
          <Avatar alt={authorName} size="xs" />
        )}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-start justify-between gap-2">
          <div className="inline-flex items-baseline gap-2 mb-0.5 flex-wrap">
            {comment.pubkey ? (
              <Link
                href={`/profile/${comment.authorNpub ?? comment.pubkey}`}
                className="text-xs font-semibold text-text-primary no-underline hover:text-primary transition-colors"
              >
                {authorName}
              </Link>
            ) : null}
            <time
              className="text-xs text-text-muted"
              dateTime={new Date(comment.createdAt * 1000).toISOString()}
              suppressHydrationWarning
            >
              {timeAgo(comment.createdAt)}
            </time>
          </div>
          {/* More menu: delete for the author, mute and block for everyone else */}
          <div className="relative shrink-0" ref={menuRef}>
              <button
                className="p-1 rounded-full text-text-muted hover:text-text-primary bg-transparent border-none cursor-pointer opacity-40 hover:opacity-100 transition-opacity"
                onClick={() => setShowMenu((v) => !v)}
                aria-label={t('options')}
                type="button"
                disabled={deleting}
              >
                <MoreHorizontal size={14} />
              </button>
              {showMenu && (
                <div
                  role="menu"
                  className="absolute right-0 top-full mt-1 min-w-[150px] bg-bg-card border border-border rounded-lg shadow-lg overflow-hidden z-30 animate-[fadeIn_0.1s_ease]"
                >
                  {!isAuthor && comment.pubkey && (
                    <RemoveTagMenuItem eventId={comment.id} views={mentions} kind="comment" size="xs" onDone={() => setShowMenu(false)} />
                  )}
                  {!isAuthor && comment.pubkey && (
                    <MuteMenuItems viewer={viewerPubkey} author={comment.pubkey} onDone={() => setShowMenu(false)} size="xs" />
                  )}
                  {!isAuthor && comment.pubkey && (
                    <BlockMenuItems
                      viewer={viewerPubkey}
                      author={comment.pubkey}
                      size="xs"
                      onChoose={(choice) => {
                        setShowMenu(false);
                        blockMenu.choose(choice);
                      }}
                    />
                  )}
                  {!isAuthor ? null : confirmDelete ? (
                    <div className="px-3 py-2">
                      <p className="text-[11px] text-text-muted mb-2">{t('deleteConfirm')}</p>
                      <div className="flex gap-1.5">
                        <button
                          role="menuitem"
                          className="flex-1 px-2 py-1.5 text-[11px] font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-sm transition-colors"
                          onClick={handleDelete}
                          disabled={deleting}
                          type="button"
                        >
                          {deleting ? <Loader2 size={11} className="animate-spin inline" /> : t('delete')}
                        </button>
                        <button
                          role="menuitem"
                          className="flex-1 px-2 py-1.5 text-[11px] text-text-muted bg-transparent hover:bg-surface rounded-sm transition-colors"
                          onClick={() => { setConfirmDelete(false); setShowMenu(false); }}
                          type="button"
                        >
                          {t('cancel')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      role="menuitem"
                      className="flex items-center gap-2 w-full px-3 py-2 text-xs text-rose-500 bg-transparent hover:bg-[rgba(244,63,94,0.08)] transition-colors"
                      onClick={() => setConfirmDelete(true)}
                      disabled={deleting}
                      type="button"
                    >
                      <Trash2 size={12} />
                      {t('delete')}
                    </button>
                  )}
                </div>
              )}
          </div>
        </div>
        <p className="text-sm text-text-primary leading-relaxed whitespace-pre-wrap wrap-break-word text-pretty">
          <MentionText text={comment.content ?? ''} mentions={mentions} />
        </p>
      </div>
      {!isAuthor && viewerPubkey && comment.pubkey && blockMenu.dialog}
    </div>
  );
}

export function CommentSection({ postId, postPubkey, initialComments, readOnly = null }: CommentSectionProps) {
  const t = useTranslations('comments');
  const tm = useTranslations('mutes');
  const { npub, avatarUrl, displayName } = useAuthStore();
  // null on the server and during hydration: the server HTML shows the sign-in prompt
  const pubkey = useViewerPubkey();
  const signerToast = useSignerErrorToast();
  const { addToast } = useUIStore();

  const [comments, setComments] = useState<ThreadItem[]>(() => initialComments.map(toItem));
  const [text, setText] = useState('');
  /** The people picked after `@` */
  const [picked, setPicked] = useState<PickedMention[]>([]);
  const [sending, setSending] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const charCount = textLength(text);
  const notified = useMemo(() => {
    const { people } = peopleOf(1111, pubkey ?? '', toEventContent(text, picked).mentions);
    return people.map((p) => ({ pubkey: p.pubkey, label: picked.find((x) => x.pubkey === p.pubkey)?.label ?? shortKey(p.pubkey), relayHint: p.relayHint }));
  }, [text, picked, pubkey]);

  // Muted comments: hidden like deleted ones, until "Show". A thread mute of a comment
  // (another app's `e` item) covers every reply under it; the post's own thread mute does not hide
  // its comments here: it keeps the post out of the feed and the notifications, and this is the
  // page the viewer opened
  const muteFilter = useMuteFilter();
  const [shownMuted, setShownMuted] = useState<ReadonlySet<string>>(() => new Set());
  const mutedIds = useMemo(() => {
    const parentOf = new Map(comments.map((c) => [c.id, c.replyToId] as const));
    const lineOf = (c: ThreadItem) => {
      const line: string[] = [c.id];
      for (let p = c.replyToId; p && !line.includes(p); p = parentOf.get(p) ?? null) line.push(p);
      return line;
    };
    return new Map(comments.flatMap((c) => {
      if (c.deleted) return [];
      const reason = muteFilter({ pubkey: c.pubkey, content: c.content, threadIds: lineOf(c), mentions: c.mentions });
      // An account the viewer blocks is never shown on a click
      if (reason === null || (reason !== 'blocked' && shownMuted.has(c.id))) return [];
      return [[c.id, reason] as const];
    }));
  }, [comments, shownMuted, muteFilter]);
  const shownComments = useMemo(() => {
    if (mutedIds.size === 0) return comments;
    const hidden = (c: ThreadItem) => c.deleted || mutedIds.has(c.id);
    const keep = placeholderIds(comments.map((c) => ({ id: c.id, replyToId: c.replyToId, deleted: hidden(c) })));
    return comments.filter((c) => !hidden(c) || keep.has(c.id));
  }, [comments, mutedIds]);
  const showMuted = useCallback((id: string) => setShownMuted((prev) => new Set([...prev, id])), []);

  const children = useMemo(() => threadChildren(shownComments), [shownComments]);
  const liveCount = comments.filter((c) => !c.deleted).length;

  // A deleted comment keeps its place only while a reply sits under it
  const handleCommentDeleted = useCallback((id: string) => {
    setComments((prev) => visibleThread(prev.map((c) => (c.id === id ? { ...c, deleted: true, content: null } : c))));
  }, []);

  // Auto-grow textarea
  const handleTextChange = (value: string) => {
    setText(value);
    const el = textareaRef.current;
    if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; }
  };

  const handleSend = useCallback(async () => {
    if (!pubkey || !text.trim() || sending || textLength(text) > COMMENT_MAX_CHARS) return;
    // A secret key is never published
    if (containsSecretKey(text)) {
      addToast(t('secretKey'), 'error', 8000);
      return;
    }
    // Mentions as references, a `p` each
    const body = toEventContent(text.trim(), picked);
    const people = peopleOf(1111, pubkey, body.mentions);
    if (people.tooMany) {
      addToast(t('tooManyMentions', { max: MENTIONS_PER_COMMENT }), 'error');
      return;
    }
    if (textLength(body.content) > COMMENT_STORED_CHARS) {
      addToast(t('tooLong'), 'error');
      return;
    }
    setSending(true);
    try {
      const { event, platform } = await publishComment(body.content, postId, postPubkey, { mentions: people.people });
      // The platform relay stores it; the index service shows it on the server a moment later
      if (event && platform.ok) {
        // 1. Optimistic UI update
        const newComment: ThreadItem = {
          id: event.id,
          pubkey: event.pubkey,
          content: body.content,
          replyToId: null,
          createdAt: event.created_at,
          deleted: false,
          authorName: displayName ?? undefined,
          authorNpub: npub ?? undefined,
          authorAvatar: avatarUrl ?? undefined,
          // The names just picked, until the server shows the thread again
          mentions: Object.fromEntries(notified.map((p) => [p.pubkey, { label: p.label, href: `/profile/${nip19.npubEncode(p.pubkey)}` }])),
        };
        setComments((prev) => [...prev, newComment]);
        setText('');
        setPicked([]);
        if (textareaRef.current) { textareaRef.current.style.height = 'auto'; }

        addToast(t('posted'), 'success');
      } else {
        console.warn('[Comments] platform relay refused:', platform.reason);
        addToast(t('relayFailed'), 'error');
      }
    } catch (err) {
      console.error('[Comments] publish error:', err);
      // Signer refused or timed out: the text stays in the box for a retry
      if (!signerToast(err)) addToast(t('postFailed'), 'error');
    } finally {
      setSending(false);
    }
  }, [pubkey, text, picked, notified, sending, postId, postPubkey, displayName, npub, avatarUrl, addToast, signerToast, t]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) handleSend();
  };

  const renderThread = (parent: string | null, depth: number) => {
    const list = children.get(parent);
    if (!list?.length) return null;
    return (
      <div className={`flex flex-col gap-5 ${depth > 0 ? 'mt-4' : ''}`}>
        {list.map((c) => (
          <div key={c.id} className={`group/comment ${depth > 0 && depth <= MAX_INDENT ? 'pl-4 border-l border-border' : ''}`}>
            {mutedIds.get(c.id) === 'blocked' ? (
              <CommentPlaceholder hidden />
            ) : mutedIds.has(c.id) ? (
              <MutedPlaceholder onShow={() => showMuted(c.id)} />
            ) : (
              <CommentItem
                comment={c}
                viewerPubkey={pubkey ?? null}
                onDeleted={handleCommentDeleted}
              />
            )}
            {renderThread(c.id, depth + 1)}
          </div>
        ))}
      </div>
    );
  };

  return (
    <section id="comments" className="mt-2 border-t border-border" aria-labelledby="comments-heading">
      <div className="sm:px-5 p-4">
        <h2 id="comments-heading" className="flex items-center gap-2 text-sm font-semibold text-text-secondary uppercase tracking-wide mb-4">
          <MessageCircle size={14} aria-hidden="true" />
          {liveCount > 0 ? t('titleCount', { count: liveCount }) : t('title')}
        </h2>

        {/* ── Comment list ── */}
        {shownComments.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-8 text-text-muted">
            <MessageCircle size={28} strokeWidth={1.5} className="opacity-40" aria-hidden="true" />
            <p className="text-sm">{comments.length > 0 ? tm('allHidden') : t('empty')}</p>
          </div>
        ) : (
          <div className="mb-6">{renderThread(null, 0)}</div>
        )}

        {/* ── Comment input (hidden when the thread is read-only) ── */}
        {readOnly ? (
          <div className="flex items-center gap-3 pt-4 border-t border-border">
            <Trash2 size={15} className="text-text-muted shrink-0" aria-hidden="true" />
            <p className="text-sm text-text-muted">{t(READ_ONLY_TEXT[readOnly])}</p>
          </div>
        ) : pubkey ? (
          <div className="flex items-start gap-3 pt-4 border-t border-border">
            <div className="shrink-0 mt-0.5">
              {avatarUrl ? (
                <div className="rounded-full overflow-hidden ring-2 ring-border size-8">
                  <Image src={avatarUrl} alt="" width={32} height={32} className="object-cover size-full" unoptimized />
                </div>
              ) : (
                <Avatar alt={displayName ?? npub?.slice(0, 8) ?? 'You'} size="xs" />
              )}
            </div>
            <div className="flex-1 relative flex flex-col gap-1.5">
              <MentionTextarea
                id="comment-input"
                textareaRef={textareaRef}
                className="w-full min-h-11 max-h-50 bg-bg-input border border-border rounded-lg text-text-primary text-sm px-4 py-2.5 pr-12 resize-none overflow-hidden outline-none placeholder:text-text-muted transition-colors duration-150 focus:border-border-focus focus:shadow-[0_0_0_3px_rgba(108,99,255,0.15)] disabled:opacity-50"
                value={text}
                onValueChange={handleTextChange}
                picked={picked}
                onPickedChange={setPicked}
                mentionsEnabled
                postId={postId}
                onKeyDown={handleKeyDown}
                placeholder={t('placeholder')}
                rows={1}
                maxLength={COMMENT_MAX_CHARS * 2}
                disabled={sending}
                aria-label={t('inputLabel')}
              />
              <button
                type="button"
                className="absolute right-2.5 top-1.5 flex items-center justify-center rounded-full bg-primary text-white cursor-pointer border-none transition-all duration-150 hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed size-8"
                onClick={handleSend}
                disabled={!text.trim() || sending || charCount > COMMENT_MAX_CHARS}
                aria-label={t('send')}
                title={t('sendHint')}
              >
                {sending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
              </button>
              {charCount > COMMENT_MAX_CHARS * 0.9 && (
                <span className={`self-end text-xs font-mono tabular-nums ${charCount > COMMENT_MAX_CHARS ? 'text-error' : 'text-text-muted'}`} aria-live="polite">
                  {charCount}/{COMMENT_MAX_CHARS}
                </span>
              )}
              <NotifiedPeople people={notified} removable={new Set()} onRemove={() => {}} max={MENTIONS_PER_COMMENT} />
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-3 pt-4 border-t border-border">
            <LogIn size={16} className="text-text-muted shrink-0" aria-hidden="true" />
            <p className="text-sm text-text-muted">
              {t.rich('loginPrompt', {
                link: (chunks) => <Link href="/login" className="text-primary hover:underline">{chunks}</Link>,
              })}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
