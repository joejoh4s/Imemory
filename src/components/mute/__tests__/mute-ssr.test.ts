/**
 * The server render (and a visitor who is not signed in) shows everything; muted
 * items go only in the signed-in viewer's browser, once their list is loaded. Rendering the
 * filtering components must not touch browser globals.
 */
import { createElement, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', () => ({
  useTranslations: () => Object.assign((key: string) => key, { has: () => false }),
}));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => createElement('a', { href }, children),
}));
vi.mock('@/hooks/useViewerPubkey', () => ({ useViewerPubkey: () => null }));

import { PostGrid } from '@/components/post/PostGrid/PostGrid';
import { MutedProfileGate, MuteProfileButton } from '../MuteProfile';
import { useMuteStore } from '@/stores/muteStore';
import { muteRules } from '@/lib/nostr/lists/mute';

const hex = (c: string) => c.repeat(64);

describe('mute filtering on the server', () => {
  it('renders every post and the profile content, even when a list is in the store', () => {
    expect(typeof window).toBe('undefined');
    // A list of someone loaded: the server render has no viewer, so it does not apply
    useMuteStore.setState({ pubkey: hex('1'), status: 'ready', view: { entries: [], rules: muteRules([['p', hex('a')]]), locked: false } });
    const posts = [hex('a'), hex('b')].map((pubkey, i) => ({
      id: hex(String(i + 2)), pubkey, title: null, content: `caption ${i}`, images: [], groupId: null, createdAt: new Date(0),
    }));
    const grid = renderToString(createElement(PostGrid, { posts }));
    expect(grid).toContain(`/post/${hex('2')}`);
    expect(grid).toContain(`/post/${hex('3')}`);

    const gate = renderToString(createElement(MutedProfileGate, { pubkey: hex('a') }, createElement('p', null, 'profile content')));
    expect(gate).toContain('profile content');
    expect(renderToString(createElement(MuteProfileButton, { pubkey: hex('a') }))).toBe('');
  });
});
