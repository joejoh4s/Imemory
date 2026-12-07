/**
 * Tags taken off in this browser. One request per tag, also when "Remove my tag" is
 * chosen again while the first request runs; the viewer's own mention shows as the short
 * npub once taken off.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { shortNpub } from '@/lib/mentions/rules';

const removeMyTag = vi.hoisted(() => vi.fn());
vi.mock('@/lib/mentions/controls-client', () => ({ removeMyTag }));
const { takeTagOff, tagGoneOrGoing, useRemovedTagStore, withoutRemovedTag } = await import('../removedTagStore');

const ME = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const EVENT = 'c'.repeat(64);

afterEach(() => {
  useRemovedTagStore.getState().reset();
  removeMyTag.mockReset();
});

describe('removedTagStore', () => {
  it('sends one request per tag: a second call while the first runs, or after it, sends nothing', async () => {
    let finish: (x: string) => void = () => {};
    removeMyTag.mockImplementation(() => new Promise<string>((resolve) => { finish = resolve; }));
    const first = takeTagOff(ME, EVENT);
    expect(tagGoneOrGoing(useRemovedTagStore.getState(), ME, EVENT)).toBe(true);
    expect(await takeTagOff(ME, EVENT)).toBeUndefined();
    finish('42');
    expect(await first).toBe('42');
    expect(await takeTagOff(ME, EVENT)).toBeUndefined();
    expect(removeMyTag).toHaveBeenCalledTimes(1);
    // Another viewer's tag on the same event is theirs
    expect(tagGoneOrGoing(useRemovedTagStore.getState(), OTHER, EVENT)).toBe(false);
  });

  it('a failed request leaves the tag as it was, and it can be tried again', async () => {
    removeMyTag.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(null);
    await expect(takeTagOff(ME, EVENT)).rejects.toThrow('offline');
    expect(tagGoneOrGoing(useRemovedTagStore.getState(), ME, EVENT)).toBe(false);
    expect(await takeTagOff(ME, EVENT)).toBeNull();
    expect(useRemovedTagStore.getState().removed.has(`${ME}:${EVENT}`)).toBe(true);
  });

  it("shows the viewer's own mention as the short npub once taken off, nobody else's", () => {
    const views = { [ME]: { label: 'Me', href: '/profile/x' }, [OTHER]: { label: 'Other', href: '/profile/y' } };
    expect(withoutRemovedTag(views, ME, false)).toBe(views);
    expect(withoutRemovedTag(views, null, true)).toBe(views);
    expect(withoutRemovedTag(views, ME, true)).toEqual({ [ME]: { label: shortNpub(ME), href: null }, [OTHER]: views[OTHER] });
  });
});
