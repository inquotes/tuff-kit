/**
 * Laying out one line of text the way the game does for signs: the component is split at the
 * sign's maximum line width (`StringSplitter.LineBreakFinder`) and only the first line is kept;
 * glyphs advance by `GlyphInfo.getAdvance(bold)`; the line's width is `ceil` of the sum.
 */

import type { Font, Glyph } from './font.ts';
import type { TextRun, TextStyle } from './textComponent.ts';

export interface PlacedGlyph {
  readonly codePoint: number;
  readonly glyph: Glyph;
  readonly style: TextStyle;
  /** Pen position from the line's start, in text pixels. */
  readonly x: number;
  /** Advance including bold. */
  readonly advance: number;
}

export interface LaidOutLine {
  readonly glyphs: readonly PlacedGlyph[];
  /** `Font.width`: the advances summed, rounded up. */
  readonly width: number;
}

interface Char {
  readonly codePoint: number;
  readonly style: TextStyle;
}

/**
 * The first line of `runs` when wrapped at `maxWidth` (`Font.split(text, maxWidth).get(0)`).
 * Breaking happens when the running width exceeds `maxWidth` after some visible character: at the
 * last space if there was one (the space and what follows are dropped), else before the character
 * that overflowed. A newline ends the line.
 */
export function firstLine(runs: readonly TextRun[], font: Font, maxWidth: number): LaidOutLine {
  const chars: Char[] = [];
  for (const run of runs) for (const ch of run.text) chars.push({ codePoint: ch.codePointAt(0)!, style: run.style });

  let end = chars.length;
  let lastSpace = -1;
  let width = 0;
  let hadNonZero = false;
  for (let i = 0; i < chars.length; i++) {
    const { codePoint, style } = chars[i]!;
    if (codePoint === 10) {
      end = i;
      break;
    }
    if (codePoint === 32) lastSpace = i;
    const w = advanceOf(font.glyph(codePoint), style);
    width += w;
    if (hadNonZero && width > maxWidth) {
      end = lastSpace !== -1 ? lastSpace : i;
      break;
    }
    hadNonZero ||= w !== 0;
  }
  return layoutChars(chars.slice(0, end), font);
}

/** Lays out runs on one line without any width limit. */
export function layoutRuns(runs: readonly TextRun[], font: Font): LaidOutLine {
  const chars: Char[] = [];
  for (const run of runs) for (const ch of run.text) chars.push({ codePoint: ch.codePointAt(0)!, style: run.style });
  return layoutChars(chars, font);
}

function layoutChars(chars: readonly Char[], font: Font): LaidOutLine {
  const glyphs: PlacedGlyph[] = [];
  let x = 0;
  for (const { codePoint, style } of chars) {
    const glyph = font.glyph(codePoint);
    const advance = advanceOf(glyph, style);
    glyphs.push({ codePoint, glyph, style, x, advance });
    x = Math.fround(x + advance);
  }
  return { glyphs, width: Math.ceil(x) };
}

function advanceOf(glyph: Glyph, style: TextStyle): number {
  return glyph.advance + (style.bold ? glyph.boldOffset : 0);
}
