import { describe, expect, it } from 'vitest';
import type { FamilyEntry, FamilyMember } from '../../preload/api.ts';
import { closeInColour, colourDistance, ONE_BLOCK_PENALTY } from './closeColour.ts';

const member = (id: string): FamilyMember => ({ id: `minecraft:${id}`, name: id, color: '#808080', shape: 'full', value: 50 });

function family(id: string, value: number, chroma: number, hue: number, blocks = 2): FamilyEntry {
  return {
    id, name: id, color: '#808080', value, hue, chroma, valueRange: [value, value], shapes: ['full'],
    members: Array.from({ length: blocks }, (_, i) => member(`${id}_${i}`)),
  };
}

describe('colour distance', () => {
  it('is plain value difference between greys, whatever their hue angles', () => {
    expect(colourDistance({ value: 40, chroma: 0, hue: 10 }, { value: 50, chroma: 0, hue: 200 })).toBeCloseTo(10);
  });

  it('counts opposite hues as far apart', () => {
    expect(colourDistance({ value: 50, chroma: 30, hue: 0 }, { value: 50, chroma: 30, hue: 180 })).toBeCloseTo(60);
    expect(colourDistance({ value: 50, chroma: 30, hue: 350 }, { value: 50, chroma: 30, hue: 10 })).toBeLessThan(11);
  });
});

describe('close in colour', () => {
  const spruce = family('spruce', 38, 27, 73);
  const darkOak = family('dark_oak', 20, 21, 67);
  const jungle = family('jungle', 52, 29, 62);
  const mudBrick = family('mud_brick', 47, 21.5, 63);
  const lapis = family('lapis', 40, 45, 280);
  const pumpkin = family('pumpkin', 39, 27, 72, 1);

  it('gives the nearest first, never the Family itself', () => {
    expect(closeInColour(spruce, [spruce, lapis, darkOak, jungle, mudBrick], 3).map((f) => f.id)).toEqual(['mud_brick', 'jungle', 'dark_oak']);
  });

  it('puts a one-block Family behind an equally close one with shapes', () => {
    const twin = family('twin', 39, 27, 72);
    expect(closeInColour(spruce, [pumpkin, twin], 2).map((f) => f.id)).toEqual(['twin', 'pumpkin']);
    expect(ONE_BLOCK_PENALTY).toBeGreaterThan(0);
  });
});
