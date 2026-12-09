/**
 * Text drawn by entities: placeholder labels and text displays. Glyphs come from the game's font
 * (`builtin/font.ts`) as run-time textures, laid out as the game's `Font` does.
 */

import type { Pose } from '../builtin/boxes.ts';
import { glyphImages, type Font, type Glyph } from '../builtin/font.ts';
import type { TextRun } from '../builtin/textComponent.ts';
import type { LaidOutLine, PlacedGlyph } from '../builtin/textLayout.ts';
import { CUTOUT, type Layer } from '../mesh/bake.ts';
import type { CellQuad } from '../mesh/sources.ts';
import type { RuntimeImages } from './types.ts';

/** `Font.lineHeight`. */
export const LINE_HEIGHT = 9;

interface Char {
  readonly codePoint: number;
  readonly run: TextRun;
}

/**
 * `Font.split(text, maxWidth)` (`StringSplitter.splitLines`): lines break at newlines, and where
 * the running width passes `maxWidth` after a visible character: at the last space (dropped) if
 * the line has one, else before the character that overflowed.
 */
export function splitLines(runs: readonly TextRun[], font: Font, maxWidth: number): LaidOutLine[] {
  const chars: Char[] = [];
  for (const run of runs) for (const ch of run.text) chars.push({ codePoint: ch.codePointAt(0)!, run });
  const lines: LaidOutLine[] = [];
  let start = 0;
  while (start <= chars.length) {
    let end = chars.length;
    let next = chars.length + 1;
    let lastSpace = -1;
    let width = 0;
    let visible = false;
    for (let i = start; i < chars.length; i++) {
      const { codePoint, run } = chars[i]!;
      if (codePoint === 10) {
        end = i;
        next = i + 1;
        break;
      }
      if (codePoint === 32) lastSpace = i;
      const w = advance(font.glyph(codePoint), run);
      width += w;
      if (visible && width > maxWidth) {
        if (lastSpace !== -1) {
          end = lastSpace;
          next = lastSpace + 1;
        } else {
          end = i;
          next = i;
        }
        break;
      }
      visible ||= w !== 0;
    }
    lines.push(layout(chars.slice(start, end), font));
    if (next > chars.length) break;
    start = next;
  }
  return lines;
}

/** One line without wrapping. */
export function layoutText(text: string, font: Font, run: TextRun['style'] = {}): LaidOutLine {
  const r: TextRun = { text, style: run };
  return layout([...text].map((ch) => ({ codePoint: ch.codePointAt(0)!, run: r })), font);
}

function layout(chars: readonly Char[], font: Font): LaidOutLine {
  const glyphs: PlacedGlyph[] = [];
  let x = 0;
  for (const { codePoint, run } of chars) {
    const glyph = font.glyph(codePoint);
    const a = advance(glyph, run);
    glyphs.push({ codePoint, glyph, style: run.style, x, advance: a });
    x = Math.fround(x + a);
  }
  return { glyphs, width: Math.ceil(x) };
}

function advance(glyph: Glyph, run: TextRun): number {
  return glyph.advance + (run.style.bold ? glyph.boldOffset : 0);
}

/** Registers the glyph images a line draws. */
export function addGlyphImages(lines: readonly LaidOutLine[], images: RuntimeImages): void {
  const glyphs = new Set<Glyph>();
  for (const line of lines) for (const g of line.glyphs) glyphs.add(g.glyph);
  for (const [id, image] of glyphImages(glyphs)) images.add(id, () => image);
}

export interface TextStyleOptions {
  /** 0xRRGGBB. */
  readonly color: number;
  /** Draw the game's drop shadow (one pixel right and down, colour × 0.25). */
  readonly shadow?: boolean;
  readonly emission?: number;
  readonly layer?: Layer;
  /** Brightness byte (0–255) the quads are shaded with; 255 by default (text is unshaded). */
  readonly shade?: number;
}

/**
 * Quads for one laid-out line at (`x`, `y`) in text pixels (x right, y down). `pose` maps text
 * pixels to volume coordinates and must flip y (e.g. ends with `scale(s, -s, s)`), so the text
 * faces +z of the frame before the flip.
 */
export function lineQuads(line: LaidOutLine, x: number, y: number, pose: Pose, style: TextStyleOptions, out: CellQuad[]): void {
  const emission = style.emission ?? 0;
  const layer = style.layer ?? CUTOUT;
  const shade = style.shade ?? 255;
  if (style.shadow) {
    const c = style.color;
    const dark = ((((c >> 16) & 255) * 0.25) << 16) | ((((c >> 8) & 255) * 0.25) << 8) | ((c & 255) * 0.25);
    for (const placed of line.glyphs) glyphQuads(placed, x + placed.x + placed.glyph.shadowOffset, y + placed.glyph.shadowOffset, -0.03, pose, dark, emission, layer, shade, out);
  }
  for (const placed of line.glyphs) glyphQuads(placed, x + placed.x, y, 0, pose, placed.style.color ?? style.color, emission, layer, shade, out);
}

function glyphQuads(placed: PlacedGlyph, x: number, y: number, z: number, pose: Pose, color: number, emission: number, layer: Layer, shade: number, out: CellQuad[]): void {
  const sprite = placed.glyph.sprite;
  if (sprite === undefined) return;
  const bold = placed.style.bold === true;
  const extra = bold ? 0.1 : 0;
  const shearTop = placed.style.italic ? 1 - 0.25 * sprite.top : 0;
  const shearBottom = placed.style.italic ? 1 - 0.25 * sprite.bottom : 0;
  for (const shift of bold ? [0, placed.glyph.boldOffset] : [0]) {
    const left = x + shift + sprite.left;
    const right = x + shift + sprite.right;
    const up = y + sprite.top - extra;
    const down = y + sprite.bottom + extra;
    const positions = new Float32Array(12);
    put(positions, 0, pose.apply(left + shearTop - extra, up, z));
    put(positions, 1, pose.apply(left + shearBottom - extra, down, z));
    put(positions, 2, pose.apply(right + shearBottom + extra, down, z));
    put(positions, 3, pose.apply(right + shearTop + extra, up, z));
    const u = sprite.uMax;
    const v = sprite.vMax;
    out.push({ positions, uvs: [0, 0, 0, v, u, v, u, 0], texture: sprite.texture, layer, shade, color, emission });
  }
}

/** A solid-colour rectangle in text pixels (backgrounds), behind the text by `z` pixels. */
export function rectQuad(x0: number, y0: number, x1: number, y1: number, z: number, pose: Pose, texture: string, layer: Layer, color: number, emission: number): CellQuad {
  const positions = new Float32Array(12);
  put(positions, 0, pose.apply(x0, y0, z));
  put(positions, 1, pose.apply(x0, y1, z));
  put(positions, 2, pose.apply(x1, y1, z));
  put(positions, 3, pose.apply(x1, y0, z));
  return { positions, uvs: [0, 0, 0, 1, 1, 1, 1, 0], texture, layer, shade: 255, color, emission };
}

function put(out: Float32Array, corner: number, p: readonly [number, number, number]): void {
  out[corner * 3] = p[0];
  out[corner * 3 + 1] = p[1];
  out[corner * 3 + 2] = p[2];
}
