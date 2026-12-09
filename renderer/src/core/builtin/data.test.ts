// Block entities drawn from their data: sign text (components, font, layout, colours), banners
// (patterns, compositing, placement), heads (models, placement, profiles, skins). Font checks
// against the real 26.3 client jar are skipped when it isn't installed.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { zlibSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { memorySource } from '../assets/index.ts';
import { openZip } from '../assets/zip.ts';
import { buildAtlas } from '../atlas/index.ts';
import type { RgbaImage } from '../atlas/png.ts';
import type { CellContext, CellQuad, GeometrySource, StatePart } from '../mesh/sources.ts';
import type { BlockEntity, BlockState, BlockVolume, NbtCompound } from '../types.ts';
import {
  bannerKind, bannerModel, bannerPose, bannerSource, compositeFlag, flagModel, flagTextureId, FLAG_REST_X_ROT, patternTexture, readBannerLayers,
} from './banner.ts';
import { DYES, dyeOf } from './bannerDyes.ts';
import { bakeEntityModel, type EntityModel } from './boxes.ts';
import { loadFont } from './font.ts';
import { headSource, MOB_HEAD_MODEL, PIGLIN_HEAD_MODEL, skullKind, skullPose } from './head.ts';
import { decodeTexturesValue, defaultSkin, offlinePlayerUuid, profileKey, readHeadProfile, textureHash, uuidHex } from './headProfile.ts';
import { processSkin, skinRequest, SKIN_WAIT_MS, type SkinFetcher } from './headSkin.ts';
import { apply, darkColor, emitSide, layoutSide, readSignText, signColors, signKind, textTransform, type SideLayout } from './signText.ts';
import { flattenComponent, parseStoredComponent, parseTextColor } from './textComponent.ts';
import { firstLine, layoutRuns } from './textLayout.ts';

const JAR = join(homedir(), 'MultiMC/libraries/com/mojang/minecraft/26.3/minecraft-26.3-client.jar');
const state = (name: string, properties: Record<string, string> = {}): BlockState => ({ name: `minecraft:${name}`, properties });
const r = (v: number) => Math.round(v * 1e4) / 1e4 + 0;

function bounds(quads: readonly CellQuad[]): number[][] {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const q of quads) {
    for (let i = 0; i < 12; i++) {
      min[i % 3] = Math.min(min[i % 3]!, q.positions[i]!);
      max[i % 3] = Math.max(max[i % 3]!, q.positions[i]!);
    }
  }
  return [min.map(r), max.map(r)];
}

function emitted(part: StatePart, blockEntity?: BlockEntity): CellQuad[] {
  if (part.kind !== 'cell') throw new Error(`not a cell part: ${part.kind}`);
  const out: CellQuad[] = [];
  part.emit({ blockEntity } as unknown as CellContext, { quad: (q) => out.push(q) });
  return out;
}

/** A volume of one row of cells, each with an optional block entity. */
function volumeOf(cells: readonly [BlockState, NbtCompound | undefined][]): { volume: BlockVolume; entities: (BlockEntity | undefined)[] } {
  const states: BlockState[] = [state('air')];
  const indices = cells.map(([s]) => {
    let i = states.findIndex((t) => t.name === s.name && JSON.stringify(t.properties) === JSON.stringify(s.properties));
    if (i < 0) i = states.push(s) - 1;
    return i;
  });
  const blockEntities = new Map<number, BlockEntity>();
  const entities = cells.map(([, nbt], i) => {
    if (nbt === undefined) return undefined;
    const be: BlockEntity = { pos: [i, 0, 0], nbt };
    blockEntities.set(i, be);
    return be;
  });
  const volume = { origin: [0, 0, 0], size: [cells.length, 1, 1], states, cells: Uint32Array.from(indices), blockEntities } as unknown as BlockVolume;
  return { volume, entities };
}

/** A minimal RGBA PNG encoder for test inputs. */
function encodePng(image: RgbaImage): Uint8Array {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Uint8Array) => {
    let c = 0xffffffff;
    for (const b of bytes) c = crcTable[(c ^ b) & 255]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc(out.subarray(4, 8 + data.length)));
    return out;
  };
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, image.width);
  new DataView(header.buffer).setUint32(4, image.height);
  header.set([8, 6, 0, 0, 0], 8);
  const raw = new Uint8Array(image.height * (1 + image.width * 4));
  for (let y = 0; y < image.height; y++) raw.set(image.pixels.subarray(y * image.width * 4, (y + 1) * image.width * 4), y * (1 + image.width * 4) + 1);
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', zlibSync(raw)), chunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function solid(width: number, height: number, rgba: readonly number[]): RgbaImage {
  const pixels = new Uint8Array(width * height * 4);
  for (let i = 0; i < pixels.length; i += 4) pixels.set(rgba, i);
  return { width, height, pixels };
}

// ---------------------------------------------------------------------------
// Dyes
// ---------------------------------------------------------------------------

describe('dye colours', () => {
  it('has the 26.3 diffuse and text colours', () => {
    expect(DYES.red).toEqual({ diffuse: 0xb02e26, text: 0xff0000 });
    expect(DYES.light_blue).toEqual({ diffuse: 0x3ab3da, text: 0x9ac0cd });
    expect(DYES.black).toEqual({ diffuse: 0x1d1d21, text: 0x000000 });
  });

  it('reads names and legacy ids', () => {
    expect(dyeOf('minecraft:blue')).toBe('blue');
    expect(dyeOf(14)).toBe('red');
    expect(dyeOf(0)).toBe('white');
    expect(dyeOf('teal')).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Text components
// ---------------------------------------------------------------------------

describe('text components', () => {
  it('flattens text, extra and colours', () => {
    expect(flattenComponent({ text: 'Red ', color: 'red', extra: [{ text: 'blue', color: '#3355FF' }] })).toEqual([
      { text: 'Red ', style: { color: 0xff5555 } },
      { text: 'blue', style: { color: 0x3355ff } },
    ]);
  });

  it('applies legacy § codes: colour resets formatting, §r resets all', () => {
    expect(flattenComponent('§2green §lbold§r plain')).toEqual([
      { text: 'green ', style: { color: 0x00aa00 } },
      { text: 'bold', style: { color: 0x00aa00, bold: true } },
      { text: ' plain', style: {} },
    ]);
  });

  it('translates with arguments', () => {
    const lang = (key: string) => ({ 'x.greet': 'Hello %s and %s', 'block.minecraft.oak_sign': 'Oak Sign' })[key];
    expect(flattenComponent({ translate: 'block.minecraft.oak_sign' }, lang)).toEqual([{ text: 'Oak Sign', style: {} }]);
    expect(flattenComponent({ translate: 'x.greet', with: ['A', { text: 'B', bold: 1 }] }, lang).map((run) => run.text).join('')).toBe('Hello A and B');
  });

  it('parses JSON-format lines from older saves and keeps plain text', () => {
    expect(parseStoredComponent('{"text":"JSON text"}')).toEqual({ text: 'JSON text' });
    expect(parseStoredComponent('""')).toBe('');
    expect(parseStoredComponent('{not json')).toBe('{not json');
    expect(parseStoredComponent('plain')).toBe('plain');
    expect(parseTextColor('gold')).toBe(0xffaa00);
    expect(parseTextColor('#zz')).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Signs
// ---------------------------------------------------------------------------

describe('sign text data and colours', () => {
  it('reads both sides (26.x) and the pre-1.20 layout', () => {
    const text = readSignText({
      front_text: { messages: ['a', 'b', 'c', 'd'], color: 'red', has_glowing_text: 1 },
      back_text: { messages: ['', '', '', ''], color: 'black', has_glowing_text: 0 },
    });
    expect(text.front).toEqual({ messages: ['a', 'b', 'c', 'd'], color: 'red', glowing: true });
    expect(text.back?.color).toBe('black');
    const old = readSignText({ Text1: '{"text":"x"}', Text2: '""', Text3: '""', Text4: '""', Color: 'blue', GlowingText: 0 });
    expect(old.front?.color).toBe('blue');
    expect(old.back).toBeUndefined();
  });

  it('darkens the dye text colour by 0.4 (truncating), and outlines glowing text', () => {
    expect(darkColor({ color: 'white', glowing: false })).toBe(0x666666);
    expect(darkColor({ color: 'red', glowing: false })).toBe(0x660000);
    expect(darkColor({ color: 'light_blue', glowing: false })).toBe(0x3d4c52);
    expect(signColors({ color: 'black', glowing: false })).toEqual({ text: 0, outline: undefined });
    expect(signColors({ color: 'white', glowing: true })).toEqual({ text: 0xffffff, outline: 0x666666 });
    expect(signColors({ color: 'black', glowing: true })).toEqual({ text: 0, outline: 0xf0ebcc });
  });

  it('knows the sign kinds', () => {
    expect(signKind('minecraft:oak_sign')).toBe('standing');
    expect(signKind('minecraft:spruce_wall_sign')).toBe('wall');
    expect(signKind('minecraft:bamboo_hanging_sign')).toBe('hanging');
    expect(signKind('minecraft:cherry_wall_hanging_sign')).toBe('wall_hanging');
    expect(signKind('minecraft:stone')).toBeUndefined();
  });

  it('places the text origin as the game does', () => {
    const at = (m: readonly number[], x: number, y: number) => {
      const out: number[] = [];
      apply(m, x, y, 0, out, 0);
      return out.map(r);
    };
    // Standing, rotation 0: centre of the board, 1/3 up, 0.046667 out (south).
    expect(at(textTransform('standing', state('oak_sign', { rotation: '0' }), true), 0, 0)).toEqual([0.5, 0.8333, 0.5467]);
    // Back side faces the other way; 96 text px make one block, y down.
    expect(at(textTransform('standing', state('oak_sign', { rotation: '0' }), false), 96, 96)).toEqual([-0.5, -0.1667, 0.4533]);
    // Wall sign facing south sits against the north side of its cell.
    expect(at(textTransform('wall', state('oak_wall_sign', { facing: 'south' }), true), 0, 0)).toEqual([0.5, 0.5208, 0.1092]);
    // Wall facing east: the text faces +x.
    expect(at(textTransform('wall', state('oak_wall_sign', { facing: 'east' }), true), 0, 0)).toEqual([0.1092, 0.5208, 0.5]);
    // Hanging: 0.0140625 per text px.
    expect(at(textTransform('hanging', state('oak_hanging_sign', { rotation: '0' }), true), 0, 0)).toEqual([0.5, 0.305, 0.573]);
  });
});

describe.skipIf(!existsSync(JAR))('font and layout (client jar 26.3)', () => {
  // Vitest still runs a skipped suite's body to collect it; don't open a jar that isn't there.
  if (!existsSync(JAR)) return;
  const jar = openZip(existsSync(JAR) ? readFileSync(JAR) : new Uint8Array(), 'client jar 26.3');
  const font = loadFont(jar);
  const text = (s: string) => [{ text: s, style: {} }];

  it('reads glyph advances from the bitmap and space providers', () => {
    expect([...'AiIl M.'].map((c) => font.glyph(c.codePointAt(0)!).advance)).toEqual([6, 2, 4, 3, 4, 6, 2]);
    expect(font.glyph(32).sprite).toBeUndefined();
    expect(font.has('é'.codePointAt(0)!)).toBe(true);
    expect(font.has('Ж'.codePointAt(0)!)).toBe(true);
    // Not in any supported provider (the jar's unifont include is empty): the missing glyph.
    expect(font.has(0x10fffd)).toBe(false);
    expect(font.glyph(0x10fffd).advance).toBe(6);
  });

  it('places a glyph by its ascent and height', () => {
    const a = font.glyph('A'.codePointAt(0)!).sprite!;
    expect([a.left, a.right, a.top, a.bottom]).toEqual([0, 5, 0, 8]);
    const g = font.glyph('g'.codePointAt(0)!).sprite!;
    expect([g.top, g.bottom]).toEqual([0, 8]);
  });

  it('measures lines, with bold adding one per glyph', () => {
    expect(layoutRuns(text('Hello World'), font).width).toBe(55);
    expect(layoutRuns([{ text: 'Hi', style: { bold: true } }], font).width).toBe(10);
  });

  it('keeps the first line of the split: at the last space, else before the overflowing glyph', () => {
    const join = (runs: ReturnType<typeof text>, max: number) => String.fromCodePoint(...firstLine(runs, font, max).glyphs.map((g) => g.codePoint));
    expect(join(text('M'.repeat(16)), 90)).toBe('M'.repeat(15));
    expect(join(text('A long line of words'), 90)).toBe('A long line of');
    expect(join(text('first\nsecond'), 90)).toBe('first');
    expect(join(text('longer than sixty px'), 60)).toBe('longer than');
  });

  it('centres each line and steps lines by the sign line height', () => {
    const quads: CellQuad[] = [];
    const layout: SideLayout = layoutSide({ messages: ['Hi', '', 'Hi', ''], color: 'black', glowing: false }, 'standing', font);
    emitSide(layout, 'standing', [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], { quad: (q) => quads.push(q) });
    // "Hi" is 8 wide: x from -4. Lines 0 and 2 at y = -20 and 0 (line height 10, 4 lines centred).
    expect(quads).toHaveLength(4);
    expect(bounds(quads)).toEqual([[-4, -20, 0], [3, 8, 0]]);
    expect(quads.every((q) => q.color === 0 && q.emission === 0)).toBe(true);
  });

  it('draws glowing text full bright over an 8-way outline', () => {
    const quads: CellQuad[] = [];
    const layout = layoutSide({ messages: ['i', '', '', ''], color: 'white', glowing: true }, 'standing', font);
    emitSide(layout, 'standing', [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], { quad: (q) => quads.push(q) });
    expect(quads).toHaveLength(9);
    expect(quads.filter((q) => q.color === 0x666666)).toHaveLength(8);
    expect(quads.filter((q) => q.color === 0xffffff)).toHaveLength(1);
    expect(quads.every((q) => q.emission === 15)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Banners
// ---------------------------------------------------------------------------

describe('banners', () => {
  it('reads 26.x, inline and pre-1.20.5 pattern layers in order', () => {
    expect(
      readBannerLayers({
        patterns: [
          { pattern: 'minecraft:creeper', color: 'green' },
          { pattern: { asset_id: 'minecraft:globe', translation_key: 'x' }, color: 'blue' },
          { pattern: 'minecraft:border', color: 'nope' },
          { pattern: 'flower', color: 'white' },
        ],
      }),
    ).toEqual([
      { asset: 'minecraft:creeper', color: 'green' },
      { asset: 'minecraft:globe', color: 'blue' },
      { asset: 'minecraft:flower', color: 'white' },
    ]);
    expect(readBannerLayers({ Patterns: [{ Pattern: 'hh', Color: 15 }, { Pattern: 'cre', Color: 13 }, { Pattern: '??', Color: 1 }] })).toEqual([
      { asset: 'minecraft:half_horizontal', color: 'black' },
      { asset: 'minecraft:creeper', color: 'green' },
    ]);
    expect(readBannerLayers({ patterns: Array.from({ length: 20 }, () => ({ pattern: 'minecraft:cross', color: 'red' })) })).toHaveLength(16);
    expect(readBannerLayers({})).toEqual([]);
  });

  it('maps a pattern to its asset through data/<ns>/banner_pattern', () => {
    const assets = memorySource({ 'data/minecraft/banner_pattern/creeper.json': new TextEncoder().encode('{"asset_id":"other:face","translation_key":"x"}') }, 'test');
    const source = bannerSource({ assets });
    const { volume } = volumeOf([[state('red_banner', { rotation: '0' }), { patterns: [{ pattern: 'minecraft:creeper', color: 'green' }] }]]);
    // No textures in this source: nothing to composite, but the ID names the mapped asset.
    expect(source.prepare?.(volume)).toBeUndefined();
    expect(patternTexture('other:face')).toBe('other:entity/banner/face');
    expect(flagTextureId('red', [{ asset: 'other:face', color: 'green' }])).toBe('tuff-kit:banner/red/other.face.green');
  });

  it('composites layers in order over banner_base, multiplied by their colour', () => {
    const under = solid(1, 1, [255, 255, 255, 255]);
    const full = solid(1, 1, [255, 255, 255, 255]);
    const half = solid(1, 1, [255, 255, 255, 128]);
    expect([...compositeFlag(under, [[full, 0xff0000], [half, 0x0000ff]]).pixels]).toEqual([127, 0, 128, 255]);
    expect([...compositeFlag(under, [[half, 0x0000ff], [full, 0xff0000]]).pixels]).toEqual([255, 0, 0, 255]);
    // A dye's diffuse colour multiplies a white base exactly.
    expect([...compositeFlag(under, [[full, DYES.red.diffuse]]).pixels]).toEqual([0xb0, 0x2e, 0x26, 255]);
    // Transparent texels leave what is under them; the result is opaque (entitySolid).
    expect([...compositeFlag(solid(1, 1, [10, 20, 30, 0]), [[solid(1, 1, [0, 0, 0, 0]), 0xffffff]]).pixels]).toEqual([10, 20, 30, 255]);
  });

  it('builds the pole, bar and flag at the game positions', () => {
    const pose = bannerPose(state('white_banner', { rotation: '0' }))!;
    expect(bounds(bakeEntityModel(bannerModel(true), pose, { texture: 't', renderType: 'solid' }))).toEqual([
      [0.0833, 0, 0.4583],
      [0.9167, 1.8333, 0.5417],
    ]);
    const flag = bounds(bakeEntityModel(flagModel(true), pose, { texture: 't', renderType: 'solid' }));
    // Tilted back by the rest xRot, so its rear top edge rises a hair above the bar's 44 px.
    expect(flag[1]![1]).toBeCloseTo(1.8333, 2);
    expect(flag[0]![1]).toBeCloseTo(0.1667, 3);
    expect(FLAG_REST_X_ROT).toBeCloseTo(-0.0025 * Math.PI, 9);
    // A wall banner facing south hangs on the north side of its cell.
    const wall = bannerPose(state('white_wall_banner', { facing: 'south' }))!;
    expect(bounds(bakeEntityModel(bannerModel(false), wall, { texture: 't', renderType: 'solid' }))).toEqual([
      [0.0833, 0.7708, 0.0208],
      [0.9167, 0.8542, 0.1042],
    ]);
    // Rotation 4 turns it a quarter: the bar runs along z.
    const turned = bounds(bakeEntityModel(bannerModel(true), bannerPose(state('white_banner', { rotation: '4' }))!, { texture: 't', renderType: 'solid' }));
    expect([turned[0]![2], turned[1]![2]]).toEqual([0.0833, 0.9167]);
    expect(bannerKind('minecraft:light_gray_wall_banner')).toEqual({ color: 'light_gray', wall: true });
    expect(bannerKind('minecraft:banner')).toBeUndefined();
  });

  it('prepares one runtime flag texture per base colour and stack, and draws the flag with it', () => {
    const files: Record<string, Uint8Array> = {};
    for (const name of ['banner_base', 'base', 'creeper']) files[`assets/minecraft/textures/entity/banner/${name}.png`] = encodePng(solid(64, 64, [255, 255, 255, name === 'creeper' ? 128 : 255]));
    const source = bannerSource({ assets: memorySource(files, 'test') });
    const creeper = { patterns: [{ pattern: 'minecraft:creeper', color: 'green' }] };
    const { volume, entities } = volumeOf([
      [state('red_banner', { rotation: '0' }), creeper],
      [state('red_banner', { rotation: '0' }), creeper],
      [state('blue_wall_banner', { facing: 'north' }), undefined],
    ]);
    const images = source.prepare!(volume) as Map<string, RgbaImage>;
    expect([...images.keys()].sort()).toEqual(['tuff-kit:banner/blue', 'tuff-kit:banner/red', 'tuff-kit:banner/red/minecraft.creeper.green']);
    const pixel = [...images.get('tuff-kit:banner/red/minecraft.creeper.green')!.pixels.subarray(0, 4)];
    // red base (b02e26) then green (5e7c16) at alpha 128.
    expect(pixel).toEqual([Math.round(0x5e * (128 / 255) + 0xb0 * (127 / 255)), Math.round(0x7c * (128 / 255) + 0x2e * (127 / 255)), Math.round(0x16 * (128 / 255) + 0x26 * (127 / 255)), 255]);
    // The same stack again (and on a second load) is the same image.
    expect((source.prepare!(volume) as Map<string, RgbaImage>).get('tuff-kit:banner/red')).toBe(images.get('tuff-kit:banner/red'));

    const part = source.resolve(state('red_banner', { rotation: '0' }))!.part;
    const quads = emitted(part, entities[0]);
    expect(new Set(quads.map((q) => q.texture))).toEqual(new Set(['minecraft:entity/banner/banner_base', 'tuff-kit:banner/red/minecraft.creeper.green']));
    expect(quads.filter((q) => q.texture.startsWith('tuff-kit:'))).toHaveLength(6);
    expect(source.resolve(state('stone'))).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Heads
// ---------------------------------------------------------------------------

describe('heads', () => {
  const quadsOf = (model: EntityModel, s: BlockState) => bakeEntityModel(model, skullPose(s)!, { texture: 't', renderType: 'cutout' });

  it('knows the kinds', () => {
    expect(skullKind('minecraft:wither_skeleton_wall_skull')).toEqual({ type: 'wither_skeleton', wall: true });
    expect(skullKind('minecraft:dragon_head')).toEqual({ type: 'dragon', wall: false });
    expect(skullKind('minecraft:zombie_skull')).toBeUndefined();
  });

  it('places ground and wall heads as SkullBlockRenderer does', () => {
    expect(bounds(quadsOf(MOB_HEAD_MODEL, state('skeleton_skull', { rotation: '0' })))).toEqual([[0.25, 0, 0.25], [0.75, 0.5, 0.75]]);
    expect(bounds(quadsOf(MOB_HEAD_MODEL, state('skeleton_wall_skull', { facing: 'south' })))).toEqual([[0.25, 0.25, 0], [0.75, 0.75, 0.5]]);
    expect(bounds(quadsOf(MOB_HEAD_MODEL, state('skeleton_wall_skull', { facing: 'west' })))).toEqual([[0.5, 0.25, 0.25], [1, 0.75, 0.75]]);
  });

  it('turns the face toward the placer: rotation 0 faces north, a south wall head faces south', () => {
    // The face is the box's north side: texels (8, 8)–(16, 16) of the 64×32 sheet.
    const face = (quads: CellQuad[]) =>
      quads.find((q) => r(Math.min(q.uvs[0]!, q.uvs[2]!, q.uvs[4]!)) === 0.125 && r(Math.min(q.uvs[1]!, q.uvs[3]!, q.uvs[5]!)) === 0.25 && r(Math.max(q.uvs[0]!, q.uvs[2]!, q.uvs[4]!)) === 0.25)!;
    const zs = (q: CellQuad) => [q.positions[2], q.positions[5], q.positions[8], q.positions[11]].map((v) => r(v!));
    expect(zs(face(quadsOf(MOB_HEAD_MODEL, state('creeper_head', { rotation: '0' }))))).toEqual([0.25, 0.25, 0.25, 0.25]);
    expect(zs(face(quadsOf(MOB_HEAD_MODEL, state('creeper_head', { rotation: '8' }))))).toEqual([0.75, 0.75, 0.75, 0.75]);
    expect(zs(face(quadsOf(MOB_HEAD_MODEL, state('creeper_wall_head', { facing: 'south' }))))).toEqual([0.5, 0.5, 0.5, 0.5]);
  });

  it('builds the piglin head with its ears out and the dragon head with its jaw open', () => {
    // 6 boxes, 6 faces, both sides.
    expect(bakeEntityModel(PIGLIN_HEAD_MODEL, skullPose(state('piglin_head', { rotation: '0' }))!, { texture: 't', renderType: 'cutout' })).toHaveLength(72);
    const piglin = bounds(quadsOf(PIGLIN_HEAD_MODEL, state('piglin_head', { rotation: '0' })));
    // The ears reach past the 10-wide head on both sides.
    expect(piglin[0]![0]).toBeLessThan(0.5 - 5 / 16);
    expect(piglin[1]![0]).toBeGreaterThan(0.5 + 5 / 16);
    const source = headSource({ assets: memorySource({}, 'empty') });
    const dragon = bounds(emitted(source.resolve(state('dragon_head', { rotation: '0' }))!.part));
    // Snout 24 px forward of the pivot at scale 0.75: z from 0.5 − 18/16.
    expect(dragon[0]![2]).toBeCloseTo(0.5 - 18 / 16, 4);
    expect(dragon[0]![1]).toBeLessThan(0); // the open jaw hangs below the block
  });

  it('reads profiles in every layout', () => {
    const value = btoa(JSON.stringify({ textures: { SKIN: { url: 'http://textures.minecraft.net/texture/abc123', metadata: { model: 'slim' } } } }));
    expect(readHeadProfile({ profile: 'jeb_' })).toEqual({ name: 'jeb_' });
    expect(readHeadProfile({ profile: { name: 'x', id: Int32Array.from([1, 2, 3, 4]), properties: [{ name: 'textures', value }] } })).toEqual({
      name: 'x',
      id: [1, 2, 3, 4],
      skinUrl: 'http://textures.minecraft.net/texture/abc123',
      model: 'slim',
    });
    expect(readHeadProfile({ SkullOwner: { Id: '069a79f4-44e9-4726-a5be-fca90e38aaf5', Name: 'Notch', Properties: { textures: [{ Value: value }] } } })).toMatchObject({
      name: 'Notch',
      id: [0x069a79f4, 0x44e94726, 0xa5befca9 | 0, 0x0e38aaf5],
      skinUrl: 'http://textures.minecraft.net/texture/abc123',
    });
    expect(readHeadProfile({ profile: { texture: 'entity/player/wide/kai' } })).toEqual({ texture: 'minecraft:entity/player/wide/kai' });
    expect(readHeadProfile({})).toBeUndefined();
    expect(decodeTexturesValue('not base64 json')).toBeUndefined();
  });

  it('picks the default skin from the UUID as DefaultPlayerSkin does', () => {
    expect(defaultSkin(undefined)).toBe('minecraft:entity/player/slim/steve');
    expect(defaultSkin({ id: [0x069a79f4, 0x44e94726, 0xa5befca9 | 0, 0x0e38aaf5] })).toBe('minecraft:entity/player/slim/alex');
    expect(uuidHex(offlinePlayerUuid('NoSuchPlayer_x9'))).toBe('ee50b689947032c693d71797f791a262');
    expect(defaultSkin({ name: 'NoSuchPlayer_x9' })).toBe('minecraft:entity/player/wide/ari');
    expect(defaultSkin({ name: 'Steve' })).toBe('minecraft:entity/player/wide/efe');
    expect(defaultSkin({})).toBe(defaultSkin({ id: [0, 0, 0, 0] }));
  });

  it('asks only for what can be looked up, and only on Mojang hosts', () => {
    expect(textureHash('https://textures.minecraft.net/texture/ABC')).toBe('abc');
    expect(textureHash('https://evil.example/texture/abc')).toBeUndefined();
    expect(skinRequest({ skinUrl: 'http://textures.minecraft.net/texture/abc' })).toEqual({ hash: 'abc' });
    expect(skinRequest({ skinUrl: 'http://evil.example/x.png', name: 'jeb_' })).toBeUndefined();
    expect(skinRequest({ id: [1, 2, 3, 4], name: 'a' })).toEqual({ id: '00000001000000020000000300000004' });
    expect(skinRequest({ name: 'jeb_' })).toEqual({ name: 'jeb_' });
    expect(skinRequest({ name: 'not a name!' })).toBeUndefined();
    expect(skinRequest({ texture: 'minecraft:entity/player/wide/kai', name: 'jeb_' })).toBeUndefined();
    expect(profileKey({ name: 'Jeb_' })).toBe('name-jeb_');
  });

  it('processes skins as processLegacySkin does, keeping the head region', () => {
    const legacy = solid(64, 32, [1, 2, 3, 255]);
    legacy.pixels[3] = 0; // a transparent head texel: made opaque
    const out = processSkin(legacy)!;
    expect([out.width, out.height]).toEqual([64, 16]);
    expect(out.pixels[3]).toBe(255);
    // An opaque hat on a legacy skin is cleared (Notch transparency hack)...
    expect(out.pixels[(0 * 64 + 40) * 4 + 3]).toBe(0);
    // ...but one with a transparent texel is kept.
    legacy.pixels[(20 * 64 + 40) * 4 + 3] = 0;
    expect(processSkin(legacy)!.pixels[(0 * 64 + 40) * 4 + 3]).toBe(255);
    // 64×64 skins keep their hat; other sizes are rejected.
    expect(processSkin(solid(64, 64, [1, 2, 3, 255]))!.pixels[(0 * 64 + 40) * 4 + 3]).toBe(255);
    expect(processSkin(solid(64, 48, [1, 2, 3, 255]))).toBeUndefined();
  });

  describe('player head skins', () => {
    afterEach(() => vi.useRealTimers());
    const files: Record<string, Uint8Array> = {};
    for (const model of ['slim', 'wide']) {
      for (const name of ['alex', 'ari', 'efe', 'kai', 'makena', 'noor', 'steve', 'sunny', 'zuri']) {
        files[`assets/minecraft/textures/entity/player/${model}/${name}.png`] = encodePng(solid(64, 64, [9, 9, 9, 255]));
      }
    }
    const assets = memorySource(files, 'skins');
    const heads = volumeOf([
      [state('player_head', { rotation: '0' }), { profile: { name: 'jeb_', properties: [{ name: 'textures', value: btoa(JSON.stringify({ textures: { SKIN: { url: 'http://textures.minecraft.net/texture/feed' } } })) }] } }],
      [state('player_head', { rotation: '0' }), { profile: 'Dinnerbone' }],
      [state('player_head', { rotation: '0' }), undefined],
    ]);
    const skinPng = encodePng(solid(64, 64, [200, 100, 50, 255]));

    it('uses fetched skins, asks once per skin, and falls back to the default skin by UUID', async () => {
      const asked: unknown[] = [];
      const skins: SkinFetcher = async (request) => {
        asked.push(request);
        return request.hash === 'feed' ? { png: skinPng, hash: 'feed' } : undefined;
      };
      const source = headSource({ assets, skins });
      const images = (await source.prepare!(heads.volume))!;
      expect(asked).toEqual([{ hash: 'feed' }, { name: 'Dinnerbone' }]);
      expect([...images.keys()].sort()).toEqual([
        'tuff-kit:skin/asset/minecraft/entity/player/slim/steve',
        `tuff-kit:skin/asset/${defaultSkin({ name: 'Dinnerbone' }).replace(':', '/')}`,
        'tuff-kit:skin/feed',
      ].sort());
      expect([...images.get('tuff-kit:skin/feed')!.pixels.subarray(0, 4)]).toEqual([200, 100, 50, 255]);
      const part = source.resolve(state('player_head', { rotation: '0' }))!.part;
      expect(new Set(emitted(part, heads.entities[0]).map((q) => q.texture))).toEqual(new Set(['tuff-kit:skin/feed']));
      expect(new Set(emitted(part, undefined).map((q) => q.texture))).toEqual(new Set(['tuff-kit:skin/asset/minecraft/entity/player/slim/steve']));
      // Head and hat: 2 boxes, 6 faces, both sides.
      expect(emitted(part, heads.entities[0])).toHaveLength(24);
      // A second load asks again only for what had no answer.
      asked.length = 0;
      await source.prepare!(heads.volume);
      expect(asked).toEqual([{ name: 'Dinnerbone' }]);
    });

    it(`never waits more than ${SKIN_WAIT_MS} ms for skins`, async () => {
      vi.useFakeTimers();
      const source = headSource({ assets, skins: () => new Promise(() => undefined) });
      const prepared = source.prepare!(heads.volume) as Promise<ReadonlyMap<string, RgbaImage>>;
      await vi.advanceTimersByTimeAsync(SKIN_WAIT_MS);
      const images = await prepared;
      expect([...images.keys()].every((id) => id.startsWith('tuff-kit:skin/asset/'))).toBe(true);
    });

    it('draws default skins with no fetcher and survives a failing one', async () => {
      const offline = await headSource({ assets }).prepare!(heads.volume);
      expect(offline?.size).toBe(3);
      const failing = await headSource({ assets, skins: () => Promise.reject(new Error('offline')) }).prepare!(heads.volume);
      expect(failing?.size).toBe(3);
    });
  });
});

// ---------------------------------------------------------------------------
// Runtime textures in the atlas
// ---------------------------------------------------------------------------

describe('runtime textures', () => {
  it('packs in-memory images by ID instead of reading the asset stack', () => {
    const image = solid(64, 16, [10, 20, 30, 255]);
    const atlas = buildAtlas(memorySource({}, 'empty'), ['tuff-kit:skin/x', 'minecraft:block/none'], { images: new Map([['tuff-kit:skin/x', image]]) });
    expect(atlas.missing).toEqual(['minecraft:block/none']);
    const rect = atlas.rects.get('tuff-kit:skin/x')!;
    expect(rect).toBeDefined();
    expect(atlas.alpha.get('tuff-kit:skin/x')).toBe('opaque');
  });

  it('has nothing to prepare for volumes without banners or player heads', async () => {
    const sources: GeometrySource[] = [bannerSource({ assets: memorySource({}, 'empty') }), headSource({ assets: memorySource({}, 'empty') })];
    const { volume } = volumeOf([[state('stone'), undefined]]);
    expect(await Promise.all(sources.map((s) => s.prepare?.(volume)))).toEqual([undefined, undefined]);
  });
});
