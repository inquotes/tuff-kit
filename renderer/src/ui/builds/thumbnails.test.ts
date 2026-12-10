import { describe, expect, it } from 'vitest';
import type { PictureRead, WorkspaceBuild, WorkspaceVersion } from '../../preload/api.ts';
import { ipcThumbnails } from './thumbnails.ts';

const build = { name: 'cottage' } as WorkspaceBuild;
const version = (modified: number): WorkspaceVersion => ({ number: 1, id: 'cottage_v001', schematic: '/w/c.litematic', modified, hasNotes: false, hasFeedback: false });
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('ipcThumbnails', () => {
  it('asks once, gives the URL when it arrives, and asks again for a rewritten Version', async () => {
    const asked: number[] = [];
    const revoked: string[] = [];
    let made = 0;
    const answer: PictureRead = { ok: true, bytes: new Uint8Array([1, 2]), type: 'image/png' };
    const thumbs = ipcThumbnails(
      { readThumbnail: async (_b, n) => (asked.push(n), answer) },
      () => `blob:${++made}`,
      (u) => revoked.push(u),
    );
    let arrived = 0;
    thumbs.subscribe(() => arrived++);

    expect(thumbs.url(build, version(10))).toBeUndefined();
    expect(thumbs.url(build, version(10))).toBeUndefined();
    await tick();
    expect(asked).toEqual([1]);
    expect(arrived).toBe(1);
    expect(thumbs.url(build, version(10))).toBe('blob:1');

    expect(thumbs.url(build, version(20))).toBeUndefined();
    expect(revoked).toEqual(['blob:1']);
    await tick();
    expect(thumbs.url(build, version(20))).toBe('blob:2');
    expect(thumbs.idle()).toBe(true);
  });

  it('keeps the placeholder when the Render failed, without asking again', async () => {
    let asked = 0;
    const thumbs = ipcThumbnails({ readThumbnail: async () => (asked++, { ok: false, message: 'no jar' }) });
    thumbs.url(build, version(1));
    await tick();
    expect(thumbs.url(build, version(1))).toBeUndefined();
    expect(asked).toBe(1);
  });
});
