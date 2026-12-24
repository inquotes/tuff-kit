import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Graphics } from '../core/orbitFinish.ts';
import { drawGraphics } from './orbitGraphics.ts';

const graphics: Graphics = {
  brand: 'tuffbuilds.com', position: 'left', size: 1, opacity: .85,
  title: 'Meadow House', facts: '21 × 17 · 2,900 blocks', cta: 'Get the schematic',
};

// Record the actual plates and text calls without requiring a browser in Vitest.
function frame(turn: number, overrides: Partial<Graphics> = {}, guides = false, width = 1080, height = 1920) {
  const plates: number[][] = [], marks: number[][] = [];
  const words: { text: string; alpha: number }[] = [];
  vi.stubGlobal('Path2D', class {
    roundRect(...rect: number[]) { plates.push(rect); }
  });
  const ctx = {
    canvas: { width, height }, globalAlpha: 1, font: '',
    save: vi.fn(), restore: vi.fn(), resetTransform() {}, translate() {}, scale() {}, fill() {}, setLineDash() {},
    strokeRect(...rect: number[]) { marks.push(rect); },
    measureText(text: string) {
      const size = parseFloat(this.font.split(' ')[1]!);
      return { width: [...text].length * size * .55, actualBoundingBoxAscent: size * .7, actualBoundingBoxDescent: size * .2 };
    },
    fillText(text: string) { words.push({ text, alpha: this.globalAlpha }); },
  };
  drawGraphics(ctx as unknown as CanvasRenderingContext2D, { ...graphics, ...overrides }, turn, guides);
  expect(ctx.save).toHaveBeenCalled();
  expect(ctx.restore.mock.calls.length).toBe(ctx.save.mock.calls.length);
  return { words, plates, marks };
}

afterEach(() => vi.unstubAllGlobals());

describe('orbit graphics', () => {
  it('clears both sides of the loop and fades the wordmark with the first and last captions', () => {
    for (const time of [0, .5, 1, 14.25, 14.9, 15]) {
      expect(frame(time / 15)).toEqual({ words: [], plates: [], marks: [] });
    }
    for (const [time, text] of [[1.375, graphics.title], [13.875, graphics.cta]] as const) {
      const { words } = frame(time / 15);
      expect(words.map(w => w.text)).toEqual([graphics.brand, text]);
      for (const word of words) expect(word.alpha).toBeCloseTo(graphics.opacity / 2);
    }
    expect(frame(1.75 / 15).words.map(w => w.alpha)).toEqual([graphics.opacity, graphics.opacity]);
    expect(frame(4 / 15).words).toEqual([{ text: graphics.brand, alpha: graphics.opacity }]);
    expect(frame(.45, { facts: '' }).words).toEqual([{ text: graphics.brand, alpha: graphics.opacity }]);
    expect(frame(.45).words.map(w => w.text)).toEqual([graphics.brand, graphics.facts]);
    expect(frame(.8).words.map(w => w.text)).toEqual([graphics.brand, graphics.cta]);
  });

  it('draws only enabled copy, with the safe frame reserved for preview', () => {
    expect(frame(.15, { brand: '', title: ' ' })).toEqual({ words: [], plates: [], marks: [] });
    expect(frame(.45, { opacity: 0 }).plates).toEqual([]);
    const preview = frame(.8, { brand: '', cta: '' }, true);
    expect(preview.words).toEqual([]);
    expect(preview.marks[0]).toEqual([65, 270, 820, 860]);
  });

  it('wraps unspaced titles without clipping a grapheme or skipping the middle', () => {
    const title = '👩‍🌾'.repeat(45);
    const { words } = frame(.15, { brand: '', title });
    expect(words).toHaveLength(2);
    expect(words[0]!.text).toMatch(/^(👩‍🌾)+$/u);
    expect(words[1]!.text).toMatch(/^(👩‍🌾)+…$/u);
  });

  it.each([.15, .45, .8])('aligns each portrait plate with the chosen safe edge at turn %f', turn => {
    const left = frame(turn).plates;
    expect(left[0]![1]).toBe(270);
    expect(left.map(rect => rect[0])).toEqual([65, 65]);
    for (const rect of frame(turn, { position: 'right' }).plates) {
      expect(rect[0]! + rect[2]!).toBeCloseTo(885);
    }
  });

  it.each(['left', 'center', 'right'] as const)('keeps oversized %s copy inside the portrait safe zone', position => {
    const { words, plates } = frame(.15, { position, size: 1.5, brand: 'W'.repeat(90), title: 'Long title '.repeat(20) });
    expect(words[0]!.text).toMatch(/…$/);
    expect(words).toHaveLength(3);
    expect(words[1]!.text).not.toContain('…');
    for (const rect of plates) {
      const [x, y, w, h] = rect as [number, number, number, number];
      expect(x).toBeGreaterThanOrEqual(65);
      expect(x + w).toBeLessThanOrEqual(885);
      expect(y).toBeGreaterThanOrEqual(270);
      expect(y + h).toBeLessThan(1920 / 3);
    }
  });

  it.each([1080, 1920])('centers square and landscape copy at %i pixels wide', width => {
    const { plates } = frame(.15, { position: 'center' }, false, width, 1080);
    for (const rect of plates) expect(rect[0]! + rect[2]! / 2).toBeCloseTo(width / 2);
  });
});
