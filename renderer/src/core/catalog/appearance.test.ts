import { describe, expect, it } from 'vitest';
import type { RgbaImage } from '../atlas/png.ts';
import type { Direction, ModelElement, ModelFace } from '../types.ts';
import { BUSY_SCALE, drawnAppearance, lookOf, placeElements, SIDES, textureAppearance, TOP_AND_SIDES } from './appearance.ts';

function image(size: number, pixel: (x: number, y: number) => [number, number, number, number]): RgbaImage {
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) pixels.set(pixel(x, y), (y * size + x) * 4);
  return { width: size, height: size, pixels };
}

const face = (texture: string, tintIndex = -1): ModelFace => ({ texture, uv: [0, 0, 16, 16], rotation: 0, cullface: undefined, tintIndex });

function cube(textures: Partial<Record<Direction, string>>, from: [number, number, number] = [0, 0, 0], to: [number, number, number] = [16, 16, 16], tintIndex = -1): ModelElement {
  const faces: Partial<Record<Direction, ModelFace>> = {};
  for (const [dir, tex] of Object.entries(textures)) faces[dir as Direction] = face(tex, tintIndex);
  return { from, to, rotation: undefined, shade: true, lightEmission: 0, faces };
}

const all = (t: string) => ({ up: t, down: t, north: t, south: t, west: t, east: t });

const TEXTURES: Record<string, RgbaImage> = {
  red: image(16, () => [255, 0, 0, 255]),
  blue: image(16, () => [0, 0, 255, 255]),
  grey: image(16, () => [128, 128, 128, 255]),
  checker: image(16, (x, y) => ((x + y) % 2 === 0 ? [0, 0, 0, 255] : [255, 255, 255, 255])),
  holes: image(16, (x) => (x < 8 ? [0, 255, 0, 255] : [0, 0, 0, 0])),
};
const lookup = (id: string) => TEXTURES[id];
const noTint = () => -1;

describe('lookOf', () => {
  it('gives hex, L*, hue and chroma', () => {
    expect(lookOf(255, 255, 255)).toEqual({ color: '#ffffff', value: 100, hue: 0, chroma: 0 });
    expect(lookOf(0, 0, 0)).toMatchObject({ color: '#000000', value: 0, chroma: 0 });
    const red = lookOf(255, 0, 0);
    expect(red.value).toBeCloseTo(53.2, 1);
    expect(red.hue).toBeCloseTo(40, 0);
    expect(red.chroma).toBeGreaterThan(100);
  });
});

describe('drawnAppearance', () => {
  it('a flat cube is its colour, fully covered and not busy', () => {
    const look = drawnAppearance([cube(all('grey'))], TOP_AND_SIDES, lookup, noTint);
    expect(look).toMatchObject({ color: '#808080', busy: 0, coverage: 1, texture: 'grey' });
  });

  it('weights the top and four sides equally and ignores the bottom', () => {
    const look = drawnAppearance([cube({ up: 'red', down: 'red', north: 'blue', south: 'blue', west: 'blue', east: 'blue' })], TOP_AND_SIDES, lookup, noTint);
    expect(look.color).toBe('#3300cc'); // 1/5 red, 4/5 blue
    expect(look.texture).toBe('blue');
    expect(drawnAppearance([cube({ up: 'red', north: 'blue', south: 'blue', west: 'blue', east: 'blue' })], SIDES, lookup, noTint).color).toBe('#0000ff');
  });

  it('applies the tint to tinted faces', () => {
    const look = drawnAppearance([cube(all('grey'), [0, 0, 0], [16, 16, 16], 0)], TOP_AND_SIDES, lookup, () => 0x00ff00);
    expect(look.color).toBe('#008000');
  });

  it('lets transparent texels show the face behind, and counts coverage', () => {
    const overlay = cube(all('holes'));
    const behind = cube(all('red'));
    expect(drawnAppearance([behind, overlay], ['up'], lookup, noTint).color).toBe('#808000');
    const alone = drawnAppearance([overlay], ['up'], lookup, noTint);
    expect(alone).toMatchObject({ color: '#00ff00', coverage: 0.5 });
  });

  it('a slab covers all of the top and half of each side', () => {
    const slab = drawnAppearance([cube(all('grey'), [0, 0, 0], [16, 8, 16])], TOP_AND_SIDES, lookup, noTint);
    expect(slab.coverage).toBeCloseTo((1 + 4 * 0.5) / 5, 2);
  });

  it('busy is the neighbour contrast over BUSY_SCALE, capped at 1', () => {
    expect(drawnAppearance([cube(all('checker'))], TOP_AND_SIDES, lookup, noTint).busy).toBe(1);
    expect(BUSY_SCALE).toBeGreaterThan(0);
  });

  it('turns elements by the blockstate placement', () => {
    const north = cube({ north: 'red' }, [0, 0, 0], [16, 16, 0]);
    const [east] = placeElements([north], { x: 0, y: 90 });
    expect(Object.keys(east!.faces)).toEqual(['east']);
    expect(east).toMatchObject({ from: [16, 0, 0], to: [16, 16, 16] });
    const [up] = placeElements([cube({ up: 'red' })], { x: 90, y: 0 });
    expect(Object.keys(up!.faces)).toEqual(['north']);
  });
});

describe('textureAppearance', () => {
  it('averages a texture region with its tint', () => {
    expect(textureAppearance('grey', TEXTURES['grey']!, 0xff0000).color).toBe('#800000');
    expect(textureAppearance('holes', TEXTURES['holes']!, -1, [0, 0, 0.5, 1])).toMatchObject({ color: '#00ff00', coverage: 1 });
  });
});
