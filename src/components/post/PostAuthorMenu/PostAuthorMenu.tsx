'use client';

/**
 * The "More options" menu on a post. The author's: Delete, with the author's kind:5. Everyone
 * else's: mute the account or the thread (signed-in viewers), block the author; for a person the
 * post tags, "Remove my tag".
 */

import { useState, useCallback, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { MoreHorizontal, Trash2 } from 'lucide-react';
import { useUIStore } from '@/stores/uiStore';
import { POST_KIND, publishDeletion } from '@/lib/nostr/interactions';
import { waitForIndex } from '@/lib/nostr/wait-for-index';
import { useSignerErrorToast } from '@/hooks/useSignerErrorToast';
import { useViewerPubkey } from '@/hooks/useViewerPubkey';
import { MuteMenuItems } from '@/components/mute/MuteMenuItems';
import { BlockMenuItems, useBlockMenu } from '@/components/block/BlockMenuItems';
import { RemoveTagMenuItem } from '@/components/mentions/RemoveTagMenuItem';
import { useShownMentions } from '@/hooks/useShownMentions';
import { referencedPubkeys, type MentionViews } from '@/lib/mentions/rules';
import type { NostrImagePost } from '@/types/nostr';

interface PostAuthorMenuProps {
  post: NostrImagePost;
  /** Called once the post is deleted; without it the page is refreshed (the post page shows its placeholder) */
  onDeleted?: () => void;
  /** how the post's mentions show (the feed asks for them; default the post's own) */
  mentions?: MentionViews;
}

export function PostAuthorMenu({ post, onDeleted, mentions }: PostAuthorMenuProps) {
  const t = useTranslations();
  const router = useRouter();
  const { addToast } = useUIStore();
  // null on the server and during hydration, so the server-rendered post page matches
  const pubkey = useViewerPubkey();
  const signerToast = useSignerErrorToast();

  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const isAuthor = pubkey === post.pubkey;
  const shownMentions = useShownMentions(post.id, mentions ?? post.mentions);
  const authorName = post.author?.displayName || post.author?.name || `${(post.author?.npub ?? post.npub ?? post.pubkey).slice(0, 12)}…`;
  const blockMenu = useBlockMenu({ target: post.pubkey, name: authorName });

  // Close the menu on outside click
  useEffect(() => {
    if (!showMoreMenu) return;
    const handler = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setShowMoreMenu(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showMoreMenu]);

  /** After the kind:5: the feed card goes at once; the post page reloads once the index has the deletion (its placeholder) */
  const deleted = useCallback(async (kind5Id: string) => {
    if (onDeleted) onDeleted();
    else {
      await waitForIndex([kind5Id]);
      router.refresh();
    }
  }, [onDeleted, router]);

  /** The user signs a kind:5 for the post and sends it to the relays. The kind:5's id once it is deleted, else null. */
  const sendDeletion = useCallback(async (reason: string): Promise<string | null> => {
    // The people it names may have its copy on their read relays
    const named = [...new Set([...referencedPubkeys(post.content ?? ''), ...(post.tagged ?? []), ...post.images.flatMap((i) => (i.people ?? []).map((p) => p.pubkey))])];
    const { event, platform } = await publishDeletion([post.id], { kinds: [POST_KIND], reason, named });
    if (platform.ok) return event.id;
    console.error('[PostAuthorMenu] the platform relay refused the deletion:', platform.reason);
    addToast(`Failed to delete post: ${platform.reason ?? ''}`, 'error');
    return null;
  }, [post.id, post.content, post.tagged, post.images, addToast]);

  const handleDeletePost = useCallback(async () => {
    if (!isAuthor || deleting) return;
    setDeleting(true);
    setShowMoreMenu(false);
    try {
      const kind5 = await sendDeletion('post deleted');
      if (kind5) {
        addToast(t('post.deleted'), 'success');
        await deleted(kind5);
      }
    } catch (err) {
      console.error('[PostAuthorMenu] delete error:', err);
      if (!signerToast(err)) addToast('Failed to delete post', 'error');
    } finally {
      setDeleting(false);
    }
  }, [isAuthor, deleting, sendDeletion, deleted, addToast, signerToast, t]);

  return (
    <div className="relative" ref={moreMenuRef}>
      <button
        className="p-1 rounded-full text-text-muted hover:text-text-primary hover:bg-surface bg-transparent border-none cursor-pointer transition-colors"
        onClick={() => setShowMoreMenu((v) => !v)}
        aria-label={t('post.moreOptions')}
        type="button"
      >
        <MoreHorizontal size={15} />
      </button>
      {showMoreMenu && (
        <div
          role="menu"
          className="absolute right-0 top-full mt-1 w-64 bg-bg-card border border-border rounded-lg shadow-lg overflow-hidden z-30 animate-[fadeIn_0.1s_ease]"
        >
          {!isAuthor && !post.isRelayPost && (
            <RemoveTagMenuItem eventId={post.id} views={shownMentions} kind="post" onDone={() => setShowMoreMenu(false)} />
          )}
          {!isAuthor && <MuteMenuItems viewer={pubkey} author={post.pubkey} threadId={post.id} onDone={() => setShowMoreMenu(false)} />}
          {!isAuthor && (
            <BlockMenuItems
              viewer={pubkey}
              author={post.pubkey}
              onChoose={(choice) => {
                setShowMoreMenu(false);
                blockMenu.choose(choice);
              }}
            />
          )}
          {isAuthor && (
            <button
              role="menuitem"
              className="flex items-center gap-2 w-full px-4 py-2.5 text-sm text-rose-500 bg-transparent hover:bg-[rgba(244,63,94,0.08)] transition-colors"
              onClick={handleDeletePost}
              disabled={deleting}
            >
              <Trash2 size={14} aria-hidden="true" />
              {t('post.delete')}
            </button>
          )}
        </div>
      )}
      {!isAuthor && pubkey && blockMenu.dialog}
    </div>
  );
}
