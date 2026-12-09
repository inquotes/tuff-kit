/**
 * The game's font, read from the asset stack: `assets/<ns>/font/<id>.json` and the providers it
 * lists, as `FontManager` / `FontSet` resolve them (26.3).
 *
 * Supported providers:
 *   - `reference`: included in place, honouring its `filter` with the default font options
 *     (`uniform` and `jp` both off).
 *   - `space`: glyphs that only advance.
 *   - `bitmap`: a grid of characters on a PNG; each glyph's width is its last column with any
 *     non-transparent pixel, its advance `(int)(0.5 + width × scale) + 1`, its quad from
 *     `7 − ascent` down by `height` (the `BitmapProvider` / `GlyphBitmap` rules).
 * Not supported: `unihex` (the jar's `include/unifont.json` is empty; the real Unifont lives in
 * the launcher's asset store) and `ttf`. Characters no supported provider has are drawn as the
 * game's missing glyph (a 5×8 box, advance 6), as the game does for characters no provider has.
 *
 * The first provider (in file order, references expanded) that has a character wins, as in
 * `FontSet`.
 */

import { readJson } from '../assets/index.ts';
import { decodeTexture, type RgbaImage } from '../atlas/png.ts';
import type { AssetSource } from '../types.ts';

/** Where a glyph's quad sits relative to the pen position, in text pixels (y down). */
export interface GlyphSprite {
  /** Synthetic texture ID of the glyph's image (stable for a given font and character). */
  readonly texture: string;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  /**
   * The glyph's pixels (white with alpha), made on first use. Padded with transparent texels to a
   * multiple of 8 on both sides, so the atlas never stretches it (which would smear its mipmaps);
   * the glyph itself covers 0…`uMax` × 0…`vMax` of it.
   */
  image(): RgbaImage;
  readonly uMax: number;
  readonly vMax: number;
}

export interface Glyph {
  /** Advance without bold. */
  readonly advance: number;
  /** Extra advance and second-copy offset when bold. */
  readonly boldOffset: number;
  /** Offset of the drop shadow and of each outline copy. */
  readonly shadowOffset: number;
  /** Undefined for glyphs that draw nothing (spaces). */
  readonly sprite: GlyphSprite | undefined;
}

/** Texture ID of a 1×1 white pixel, for underline and strikethrough. */
export const WHITE_GLYPH_TEXTURE = 'tuff-kit:glyph/white';
const WHITE_IMAGE: RgbaImage = { width: 1, height: 1, pixels: new Uint8Array([255, 255, 255, 255]) };

/** Texture ID of the missing-glyph box. */
export const MISSING_GLYPH_TEXTURE = 'tuff-kit:glyph/missing';

/** `SpecialGlyphs.MISSING`: a 5×8 outline box, advance 6. */
const MISSING_GLYPH: Glyph = {
  advance: 6,
  boldOffset: 1,
  shadowOffset: 1,
  sprite: {
    texture: MISSING_GLYPH_TEXTURE,
    left: 0,
    right: 5,
    top: 0,
    bottom: 8,
    uMax: 5 / 8,
    vMax: 1,
    image: () => {
      const pixels = new Uint8Array(8 * 8 * 4);
      for (let i = 0; i < pixels.length; i += 4) pixels.fill(255, i, i + 3);
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 5; x++) {
          const edge = x === 0 || x + 1 === 5 || y === 0 || y + 1 === 8;
          if (edge) pixels[(y * 8 + x) * 4 + 3] = 255;
        }
      }
      return { width: 8, height: 8, pixels };
    },
  },
};

export interface Font {
  readonly id: string;
  /** The glyph for a code point (the missing glyph when no provider has it). */
  glyph(codePoint: number): Glyph;
  /** Whether a supported provider has the code point. */
  has(codePoint: number): boolean;
  /** Notes on providers that were skipped (unsupported types, unreadable files). */
  readonly notes: readonly string[];
}

interface BitmapSheet {
  readonly file: string;
  readonly textureId: string;
  readonly height: number;
  readonly ascent: number;
  readonly rows: readonly (readonly number[])[];
  image?: RgbaImage | null;
}

type Entry = { readonly kind: 'space'; readonly advance: number } | { readonly kind: 'bitmap'; readonly sheet: BitmapSheet; readonly column: number; readonly row: number };

/** Default font options: `FontOption` filters see every option as off. */
const OPTIONS: Readonly<Record<string, boolean>> = { uniform: false, jp: false };

/** Loads a font definition (`minecraft:default`) and everything it references. */
export function loadFont(assets: AssetSource, id = 'minecraft:default'): Font {
  const entries = new Map<number, Entry>();
  const notes: string[] = [];
  const glyphs = new Map<number, Glyph>();
  const seen = new Set<string>();

  const include = (fontId: string, depth: number): void => {
    if (depth > 8 || seen.has(fontId)) return;
    seen.add(fontId);
    const [ns, path] = splitId(fontId);
    let json: unknown;
    try {
      json = readJson(assets, `assets/${ns}/font/${path}.json`);
    } catch (error) {
      notes.push(`font ${fontId}: ${(error as Error).message}`);
      return;
    }
    const providers = (json as { providers?: unknown } | undefined)?.providers;
    if (!Array.isArray(providers)) {
      if (json === undefined) notes.push(`font ${fontId} not found`);
      return;
    }
    for (const provider of providers as Record<string, unknown>[]) {
      if (!passesFilter(provider['filter'])) continue;
      switch (provider['type']) {
        case 'reference':
          if (typeof provider['id'] === 'string') include(provider['id'], depth + 1);
          break;
        case 'space': {
          const advances = provider['advances'];
          if (advances && typeof advances === 'object') {
            for (const [ch, advance] of Object.entries(advances as Record<string, unknown>)) {
              const cp = ch.codePointAt(0);
              if (cp !== undefined && typeof advance === 'number' && !entries.has(cp)) entries.set(cp, { kind: 'space', advance });
            }
          }
          break;
        }
        case 'bitmap': {
          const file = provider['file'];
          const chars = provider['chars'];
          if (typeof file !== 'string' || !Array.isArray(chars)) break;
          const rows = chars.map((row) => (typeof row === 'string' ? [...row].map((c) => c.codePointAt(0)!) : []));
          const sheet: BitmapSheet = {
            file,
            textureId: namespacedId(file).replace(/\.png$/, ''),
            height: typeof provider['height'] === 'number' ? provider['height'] : 8,
            ascent: typeof provider['ascent'] === 'number' ? provider['ascent'] : 0,
            rows,
          };
          rows.forEach((row, r) =>
            row.forEach((cp, c) => {
              if (cp !== 0 && !entries.has(cp)) entries.set(cp, { kind: 'bitmap', sheet, column: c, row: r });
            }),
          );
          break;
        }
        default:
          notes.push(`font ${fontId}: provider type ${String(provider['type'])} is not supported`);
      }
    }
  };
  include(id, 0);

  const sheetImage = (sheet: BitmapSheet): RgbaImage | undefined => {
    if (sheet.image === undefined) {
      try {
        sheet.image = decodeTexture(assets, sheet.textureId) ?? null;
      } catch {
        sheet.image = null;
      }
      if (sheet.image === null) notes.push(`font texture ${sheet.file} is missing`);
    }
    return sheet.image ?? undefined;
  };

  const make = (cp: number): Glyph => {
    const entry = entries.get(cp);
    if (entry === undefined) return MISSING_GLYPH;
    if (entry.kind === 'space') return { advance: entry.advance, boldOffset: 1, shadowOffset: 1, sprite: undefined };
    const { sheet } = entry;
    const image = sheetImage(sheet);
    if (image === undefined) return MISSING_GLYPH;
    const columns = Math.max(1, ...sheet.rows.map((r) => r.length));
    const cellWidth = Math.floor(image.width / columns);
    const cellHeight = Math.floor(image.height / sheet.rows.length);
    const scale = sheet.height / cellHeight;
    const x0 = entry.column * cellWidth;
    const y0 = entry.row * cellHeight;
    const width = actualWidth(image, x0, y0, cellWidth, cellHeight);
    const advance = Math.trunc(0.5 + width * scale) + 1;
    if (width === 0) return { advance, boldOffset: 1, shadowOffset: 1, sprite: undefined };
    const top = 7 - sheet.ascent;
    const texture = `tuff-kit:glyph/${id.replace(':', '/')}/${cp.toString(16)}`;
    let cached: RgbaImage | undefined;
    const padded = (n: number) => Math.ceil(n / 8) * 8;
    return {
      advance,
      boldOffset: 1,
      shadowOffset: 1,
      sprite: {
        texture,
        left: 0,
        right: width * scale,
        top,
        bottom: top + cellHeight * scale,
        uMax: width / padded(width),
        vMax: cellHeight / padded(cellHeight),
        image: () => (cached ??= cropWhite(image, x0, y0, width, cellHeight, padded(width), padded(cellHeight))),
      },
    };
  };

  return {
    id,
    notes,
    has: (cp) => entries.has(cp),
    glyph(cp) {
      let glyph = glyphs.get(cp);
      if (glyph === undefined) glyphs.set(cp, (glyph = make(cp)));
      return glyph;
    },
  };
}

/** Images for every glyph texture a set of glyphs uses, plus the white pixel. */
export function glyphImages(glyphs: Iterable<Glyph>): Map<string, RgbaImage> {
  const images = new Map<string, RgbaImage>([[WHITE_GLYPH_TEXTURE, WHITE_IMAGE]]);
  for (const glyph of glyphs) if (glyph.sprite !== undefined && !images.has(glyph.sprite.texture)) images.set(glyph.sprite.texture, glyph.sprite.image());
  return images;
}

/** `BitmapProvider.getActualGlyphWidth`: one past the rightmost column with any visible pixel. */
function actualWidth(image: RgbaImage, x0: number, y0: number, cellWidth: number, cellHeight: number): number {
  for (let x = cellWidth - 1; x >= 0; x--) {
    for (let y = 0; y < cellHeight; y++) {
      if (image.pixels[((y0 + y) * image.width + x0 + x) * 4 + 3] !== 0) return x + 1;
    }
  }
  return 0;
}

/** The glyph's cell cropped to its width, at the top left of a transparent `tileWidth`×`tileHeight` tile. */
function cropWhite(image: RgbaImage, x0: number, y0: number, width: number, height: number, tileWidth: number, tileHeight: number): RgbaImage {
  const pixels = new Uint8Array(tileWidth * tileHeight * 4);
  for (let y = 0; y < height; y++) {
    const from = ((y0 + y) * image.width + x0) * 4;
    pixels.set(image.pixels.subarray(from, from + width * 4), y * tileWidth * 4);
  }
  // Fully transparent pixels get white colour so mipmapping doesn't pull edges dark.
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] === 0) {
      pixels[i] = 255;
      pixels[i + 1] = 255;
      pixels[i + 2] = 255;
    }
  }
  return { width: tileWidth, height: tileHeight, pixels };
}

function passesFilter(filter: unknown): boolean {
  if (filter === undefined || filter === null || typeof filter !== 'object') return true;
  for (const [option, wanted] of Object.entries(filter as Record<string, unknown>)) {
    if ((OPTIONS[option] ?? false) !== wanted) return false;
  }
  return true;
}

function splitId(id: string): [string, string] {
  const colon = id.indexOf(':');
  return colon < 0 ? ['minecraft', id] : [id.slice(0, colon), id.slice(colon + 1)];
}

function namespacedId(id: string): string {
  const [ns, path] = splitId(id);
  return `${ns}:${path}`;
}
