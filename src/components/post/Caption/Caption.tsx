/**
 * A post's caption with its `#hashtags` as links to their pages (the rules of
 * src/lib/hashtags/rules.ts) and its mentions as links to the people's pages (the rules of
 * src/lib/mentions/rules.ts, the views from src/lib/mentions/views.ts). Text is shown as written; a
 * `#word` that is not one of the post's hashtags stays text, and a mention without a view (or one
 * the views do not link) shows as the short npub. No hooks: Server and Client Components both
 * render it.
 */
import { Fragment } from 'react';
import { Link } from '@/i18n/navigation';
import { hashtagPath, hashtagsOfCaption } from '@/lib/hashtags/rules';
import { contentParts, mentionText, type MentionViews } from '@/lib/mentions/rules';

/** One mention: `@name` linking to the account's page, or its short npub as plain text */
export function Mention({ pubkey, views }: { pubkey: string; views: MentionViews | undefined }) {
  const v = views?.[pubkey];
  if (v?.href) {
    return (
      <Link href={v.href} className="text-primary hover:underline" data-testid="mention">
        @{v.label}
      </Link>
    );
  }
  return <span className="text-text-secondary" data-testid="mention-plain">{mentionText(pubkey, views)}</span>;
}

/**
 * `tags`: the post's hashtags (its signed `t` tags, as indexed); only those are links, so a link
 * always opens a page that lists the post. Without them, the ones the composer would write.
 */
export function Caption({ text, tags, mentions }: { text: string; tags?: readonly string[]; mentions?: MentionViews }) {
  const linked = new Set(tags ?? hashtagsOfCaption(text).tags);
  return contentParts(text, { hashtags: true }).map((part, i) =>
    part.kind === 'mention' ? (
      <Mention key={i} pubkey={part.pubkey} views={mentions} />
    ) : part.kind === 'tag' && part.tag && linked.has(part.tag) ? (
      <Link key={i} href={hashtagPath(part.tag)} className="text-primary hover:underline" data-testid="caption-hashtag">
        {part.text}
      </Link>
    ) : (
      <Fragment key={i}>{part.text}</Fragment>
    ),
  );
}

/** A comment's text with its mentions (comments have no hashtag links) */
export function MentionText({ text, mentions }: { text: string; mentions?: MentionViews }) {
  return contentParts(text).map((part, i) =>
    part.kind === 'mention' ? <Mention key={i} pubkey={part.pubkey} views={mentions} /> : <Fragment key={i}>{part.text}</Fragment>,
  );
}
