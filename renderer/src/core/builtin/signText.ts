/**
 * Sign text: the four lines of each side of a sign, drawn as glyph quads in front of the sign's
 * JSON-model board, as `AbstractSignRenderer.submitSignText` and the font renderer draw them (26.3).
 *
 * Block entity data (26.x, since 1.20): `front_text` / `back_text`, each
 * `{ messages: [4 components], color: "<dye>", has_glowing_text: 0|1 }` (components as NBT since
 * 1.21.5, JSON strings before). Pre-1.20 saves: `Text1…Text4` (JSON), `Color`, `GlowingText`,
 * front only.
 *
 * Placement (pixel → block), per side:
 *   standing / wall sign: T(½,½,½) · Ry(−angle) · [wall: T(0, −0.3125, −0.4375)] · [back: Ry(180°)]
 *                         · T(0, ⅓, 0.046667) · S(1/96, −1/96, 1/96); lines 10 px apart, 90 px wide
 *   hanging signs:        T(½, 0.9375, ½) · Ry(−angle) · T(0, −0.3125, 0) · [back: Ry(180°)]
 *                         · T(0, −0.32, 0.073) · S(0.0140625, −…, …); lines 9 px apart, 60 px wide
 * where angle is `rotation × 22.5°` for free-standing signs and `Direction.toYRot` of `facing` for
 * wall ones. Line i is drawn at y = i × h − 4h/2 and x = −width/2 (integer division).
 *
 * Colours: normal text uses the dye's text colour × 0.4 per channel (`getDarkColor`) and the sign's
 * light; glowing text uses the dye's text colour at full brightness with an 8-way outline in the
 * dark colour (`0xF0EBCC` for black). The game only outlines black glowing text within 16 blocks of
 * the camera; we always draw it (the close-up look). Runs with their own colour keep it (the outline
 * still uses the dark colour). Text quads are not shaded by direction.
 */

import type { BlockEntity, BlockState, BlockVolume, NbtCompound, NbtValue } from '../types.ts';
import type { RgbaImage } from '../atlas/png.ts';
import { readJson } from '../assets/index.ts';
import { CUTOUT } from '../mesh/bake.ts';
import type { CellContext, CellQuad, GeometrySource, QuadSink, SourceContext } from '../mesh/sources.ts';
import { DYES, dyeOf, type DyeName } from './bannerDyes.ts';
import { glyphImages, loadFont, WHITE_GLYPH_TEXTURE, type Font, type Glyph } from './font.ts';
import { flattenComponent, parseStoredComponent, type TextRun, type TextStyle, type Translations } from './textComponent.ts';
import { firstLine, type LaidOutLine } from './textLayout.ts';

export interface SignSide {
  /** The four lines, as stored. */
  readonly messages: readonly (NbtValue | undefined)[];
  readonly color: DyeName;
  readonly glowing: boolean;
}

export interface SignText {
  readonly front: SignSide | undefined;
  readonly back: SignSide | undefined;
}

/** Reads both sides of a sign's text from its block entity data (26.x layout, or pre-1.20's). */
export function readSignText(nbt: NbtCompound): SignText {
  const side = (value: NbtValue | undefined): SignSide | undefined => {
    if (value === undefined || typeof value !== 'object' || Array.isArray(value) || ArrayBuffer.isView(value)) return undefined;
    const messages = value['messages'];
    return {
      messages: Array.isArray(messages) ? messages.slice(0, 4) : [],
      color: dyeOf(value['color']) ?? 'black',
      glowing: flag(value['has_glowing_text']),
    };
  };
  if ('front_text' in nbt || 'back_text' in nbt) return { front: side(nbt['front_text']), back: side(nbt['back_text']) };
  if ('Text1' in nbt) {
    return {
      front: { messages: [nbt['Text1'], nbt['Text2'], nbt['Text3'], nbt['Text4']], color: dyeOf(nbt['Color']) ?? 'black', glowing: flag(nbt['GlowingText']) },
      back: undefined,
    };
  }
  return { front: undefined, back: undefined };
}

function flag(value: NbtValue | undefined): boolean {
  return typeof value === 'number' ? value !== 0 : value === 'true';
}

/** `ARGB.scaleRGB(color, 0.4f)`: each channel `(int)(c × 0.4f)`. */
export function darkColor(side: Pick<SignSide, 'color' | 'glowing'>): number {
  const text = DYES[side.color].text;
  if (side.color === 'black' && side.glowing) return 0xf0ebcc;
  const f = Math.fround(0.4);
  const ch = (shift: number) => Math.trunc(Math.fround(((text >> shift) & 255) * f));
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

/** Text colour and outline colour of a side, as `submitSignText` picks them. */
export function signColors(side: Pick<SignSide, 'color' | 'glowing'>): { readonly text: number; readonly outline: number | undefined } {
  const dark = darkColor(side);
  return side.glowing ? { text: DYES[side.color].text, outline: dark } : { text: dark, outline: undefined };
}

export type SignKind = 'standing' | 'wall' | 'hanging' | 'wall_hanging';

/** Which sign renderer a block uses; undefined for anything else. */
export function signKind(name: string): SignKind | undefined {
  if (!name.startsWith('minecraft:') || !name.endsWith('_sign')) return undefined;
  if (name.endsWith('_wall_hanging_sign')) return 'wall_hanging';
  if (name.endsWith('_hanging_sign')) return 'hanging';
  if (name.endsWith('_wall_sign')) return 'wall';
  return 'standing';
}

/** `Direction.toYRot`. */
const Y_ROT: Readonly<Record<string, number>> = { south: 0, west: 90, north: 180, east: 270 };

/** A 3×4 affine matrix, row-major: [m00 m01 m02 m03; m10 …; m20 …]. */
export type Affine = readonly number[];

export function multiply(a: Affine, b: Affine): Affine {
  const out: number[] = [];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) {
      let v = a[r * 4]! * b[c]! + a[r * 4 + 1]! * b[4 + c]! + a[r * 4 + 2]! * b[8 + c]!;
      if (c === 3) v += a[r * 4 + 3]!;
      out.push(v);
    }
  }
  return out;
}
export const translate = (x: number, y: number, z: number): Affine => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];
export const scale = (x: number, y: number, z: number): Affine => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0];
/** Rotation about +y by `degrees` (JOML / `Axis.YP.rotationDegrees`, right-handed). */
export function rotateY(degrees: number): Affine {
  const a = (degrees * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0];
}
export function apply(m: Affine, x: number, y: number, z: number, out: number[], at: number): void {
  out[at] = m[0]! * x + m[1]! * y + m[2]! * z + m[3]!;
  out[at + 1] = m[4]! * x + m[5]! * y + m[6]! * z + m[7]!;
  out[at + 2] = m[8]! * x + m[9]! * y + m[10]! * z + m[11]!;
}

interface SignMetrics {
  readonly lineHeight: number;
  readonly maxWidth: number;
}
const STANDING: SignMetrics = { lineHeight: 10, maxWidth: 90 };
const HANGING: SignMetrics = { lineHeight: 9, maxWidth: 60 };

export function signMetrics(kind: SignKind): SignMetrics {
  return kind === 'hanging' || kind === 'wall_hanging' ? HANGING : STANDING;
}

/** The angle (degrees) a sign's text turns by: `rotation × 22.5` or the wall facing's y rotation. */
function signAngle(kind: SignKind, state: BlockState): number {
  if (kind === 'wall' || kind === 'wall_hanging') return Y_ROT[state.properties['facing'] ?? 'south'] ?? 0;
  return Number(state.properties['rotation'] ?? 0) * 22.5;
}

/** Text pixel space → block space for one side of a sign. */
export function textTransform(kind: SignKind, state: BlockState, front: boolean): Affine {
  const angle = signAngle(kind, state);
  let m: Affine;
  if (kind === 'hanging' || kind === 'wall_hanging') {
    m = multiply(translate(0.5, 0.9375, 0.5), rotateY(-angle));
    m = multiply(m, translate(0, -0.3125, 0));
    if (!front) m = multiply(m, rotateY(180));
    const s = Math.fround(0.0140625);
    m = multiply(m, translate(0, Math.fround(-0.32), Math.fround(0.073)));
    return multiply(m, scale(s, -s, s));
  }
  m = multiply(translate(0.5, 0.5, 0.5), rotateY(-angle));
  if (kind === 'wall') m = multiply(m, translate(0, -0.3125, -0.4375));
  if (!front) m = multiply(m, rotateY(180));
  const s = Math.fround(1 / 96);
  m = multiply(m, translate(0, Math.fround(1 / 3), Math.fround(0.046666667)));
  return multiply(m, scale(s, -s, s));
}

/** One side's lines, laid out. */
export interface SideLayout {
  readonly side: SignSide;
  readonly lines: readonly LaidOutLine[];
}

export interface SignLayout {
  readonly front: SideLayout | undefined;
  readonly back: SideLayout | undefined;
}

export function layoutSide(side: SignSide, kind: SignKind, font: Font, translations?: Translations): SideLayout {
  const { maxWidth } = signMetrics(kind);
  const lines: LaidOutLine[] = [];
  for (let i = 0; i < 4; i++) {
    const runs: TextRun[] = flattenComponent(parseStoredComponent(side.messages[i]), translations);
    lines.push(firstLine(runs, font, maxWidth));
  }
  return { side, lines };
}

/** How far (text pixels) the outline sits behind the text, and underline/strikethrough in front. */
const OUTLINE_DEPTH = 0.15;
const EFFECT_DEPTH = 0.05;

/** Emits a side's glyph quads (in block units relative to the cell) to `out`. */
export function emitSide(layout: SideLayout, kind: SignKind, transform: Affine, out: QuadSink): void {
  const { lineHeight } = signMetrics(kind);
  const colors = signColors(layout.side);
  const emission = layout.side.glowing ? 15 : 0;
  const top = Math.trunc((4 * lineHeight) / 2);
  layout.lines.forEach((line, i) => {
    if (line.glyphs.length === 0) return;
    const y = i * lineHeight - top;
    const x0 = Math.trunc(-line.width / 2);
    if (colors.outline !== undefined) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          if (dx === 0 && dy === 0) continue;
          for (const placed of line.glyphs) {
            const off = placed.glyph.shadowOffset;
            glyphQuads(placed.glyph, placed.style, x0 + placed.x + dx * off, y + dy * off, -OUTLINE_DEPTH, colors.outline, transform, emission, out);
          }
        }
      }
    }
    line.glyphs.forEach((placed, index) => {
      const color = placed.style.color ?? colors.text;
      const x = x0 + placed.x;
      glyphQuads(placed.glyph, placed.style, x, y, 0, color, transform, emission, out);
      if (placed.style.strikethrough) effectQuad(index === 0 ? x - 1 : x, y + 3.5, x + placed.advance, y + 4.5, color, transform, emission, out);
      if (placed.style.underlined) effectQuad(index === 0 ? x - 1 : x, y + 8, x + placed.advance, y + 9, color, transform, emission, out);
    });
  });
}

/** `BakedSheetGlyph.renderChar` without a shadow: the glyph, and for bold a second copy one pixel right, both 0.1 px thicker. */
function glyphQuads(glyph: Glyph, style: TextStyle, x: number, y: number, z: number, color: number, m: Affine, emission: number, out: QuadSink): void {
  const sprite = glyph.sprite;
  if (sprite === undefined) return;
  const extra = style.bold ? 0.1 : 0;
  const shearTop = style.italic ? 1 - 0.25 * sprite.top : 0;
  const shearBottom = style.italic ? 1 - 0.25 * sprite.bottom : 0;
  const copies = style.bold ? [0, glyph.boldOffset] : [0];
  for (const shift of copies) {
    const left = x + shift + sprite.left;
    const right = x + shift + sprite.right;
    const up = y + sprite.top - extra;
    const down = y + sprite.bottom + extra;
    const positions: number[] = [];
    apply(m, left + shearTop - extra, up, z, positions, 0);
    apply(m, left + shearBottom - extra, down, z, positions, 3);
    apply(m, right + shearBottom + extra, down, z, positions, 6);
    apply(m, right + shearTop + extra, up, z, positions, 9);
    const u = sprite.uMax;
    const v = sprite.vMax;
    out.quad(textQuad(positions, [0, 0, 0, v, u, v, u, 0], sprite.texture, color, emission));
  }
}

function effectQuad(x0: number, y0: number, x1: number, y1: number, color: number, m: Affine, emission: number, out: QuadSink): void {
  const positions: number[] = [];
  apply(m, x0, y0, EFFECT_DEPTH, positions, 0);
  apply(m, x0, y1, EFFECT_DEPTH, positions, 3);
  apply(m, x1, y1, EFFECT_DEPTH, positions, 6);
  apply(m, x1, y0, EFFECT_DEPTH, positions, 9);
  out.quad(textQuad(positions, GLYPH_UVS, WHITE_GLYPH_TEXTURE, color, emission));
}

/** Corners top-left, bottom-left, bottom-right, top-right (counter-clockwise seen from the text's front). */
const GLYPH_UVS: readonly number[] = [0, 0, 0, 1, 1, 1, 1, 0];

function textQuad(positions: number[], uvs: readonly number[], texture: string, color: number, emission: number): CellQuad {
  return { positions, uvs, texture, layer: CUTOUT, shade: 255, color, emission };
}

/** The source: sign text added on top of the signs' JSON models. */
export function signTextSource(context: Pick<SourceContext, 'assets'>): GeometrySource {
  let font: Font | undefined;
  const getFont = () => (font ??= loadFont(context.assets));
  let lang: Record<string, string> | null | undefined;
  const translations: Translations = (key) => {
    if (lang === undefined) {
      try {
        lang = (readJson(context.assets, 'assets/minecraft/lang/en_us.json') as Record<string, string> | undefined) ?? null;
      } catch {
        lang = null;
      }
    }
    return lang?.[key];
  };
  const layouts = new WeakMap<BlockEntity, SignLayout>();
  const layoutOf = (blockEntity: BlockEntity, kind: SignKind): SignLayout => {
    let layout = layouts.get(blockEntity);
    if (layout === undefined) {
      const text = readSignText(blockEntity.nbt);
      const f = getFont();
      layout = {
        front: text.front && layoutSide(text.front, kind, f, translations),
        back: text.back && layoutSide(text.back, kind, f, translations),
      };
      layouts.set(blockEntity, layout);
    }
    return layout;
  };

  const part = {
    kind: 'cell' as const,
    textures: [] as string[],
    emit(cell: CellContext, out: QuadSink): void {
      const blockEntity = cell.blockEntity;
      const kind = signKind(cell.state.name);
      if (blockEntity === undefined || kind === undefined) return;
      const layout = layoutOf(blockEntity, kind);
      if (layout.front) emitSide(layout.front, kind, textTransform(kind, cell.state, true), out);
      if (layout.back) emitSide(layout.back, kind, textTransform(kind, cell.state, false), out);
    },
  };

  return {
    name: 'sign-text',
    resolve(state) {
      return signKind(state.name) === undefined ? undefined : { part, adds: true };
    },
    prepare(volume: BlockVolume): Map<string, RgbaImage> | undefined {
      const glyphs = new Set<Glyph>();
      for (const [index, blockEntity] of volume.blockEntities) {
        const kind = signKind(volume.states[volume.cells[index]!]!.name);
        if (kind === undefined) continue;
        const layout = layoutOf(blockEntity, kind);
        for (const side of [layout.front, layout.back]) for (const line of side?.lines ?? []) for (const g of line.glyphs) glyphs.add(g.glyph);
      }
      return glyphs.size === 0 ? undefined : glyphImages(glyphs);
    },
  };
}
