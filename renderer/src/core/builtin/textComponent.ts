/**
 * Text components as block entities store them, flattened into styled runs of plain text.
 *
 * 26.x (since 1.21.5) stores a component as NBT: a string is literal text, a compound is
 * `{text | translate | keybind | score | selector | nbt, extra?, color?, bold?, …}`, a list is its
 * first element with the rest appended as children. Older saves (1.20–1.21.4, and the
 * `Text1…Text4` of earlier signs) hold the same thing as a JSON string; such a string is parsed as
 * JSON when it looks like JSON (see `parseStoredComponent`).
 *
 * Legacy `§` formatting codes inside literal text are applied as the game's
 * `StringDecomposer.iterateFormatted` does: a colour code sets the colour and clears the other
 * formats, `§r` returns to the run's own style.
 */

import type { NbtValue } from '../types.ts';

export interface TextStyle {
  /** 0xRRGGBB, or undefined to use the text's base colour (the sign's dye). */
  readonly color?: number;
  readonly bold?: boolean;
  readonly italic?: boolean;
  readonly underlined?: boolean;
  readonly strikethrough?: boolean;
  readonly obfuscated?: boolean;
}

/** One run of text in one style. */
export interface TextRun {
  readonly text: string;
  readonly style: TextStyle;
}

/** `ChatFormatting` colours by name and by legacy code. */
const NAMED_COLORS: Readonly<Record<string, number>> = {
  black: 0x000000,
  dark_blue: 0x0000aa,
  dark_green: 0x00aa00,
  dark_aqua: 0x00aaaa,
  dark_red: 0xaa0000,
  dark_purple: 0xaa00aa,
  gold: 0xffaa00,
  gray: 0xaaaaaa,
  dark_gray: 0x555555,
  blue: 0x5555ff,
  green: 0x55ff55,
  aqua: 0x55ffff,
  red: 0xff5555,
  light_purple: 0xff55ff,
  yellow: 0xffff55,
  white: 0xffffff,
};
const CODE_COLORS = Object.values(NAMED_COLORS);

/** A component's `color` value: a formatting name or `#RRGGBB`. Undefined when unreadable. */
export function parseTextColor(value: string): number | undefined {
  if (value.startsWith('#')) {
    const hex = value.slice(1);
    return /^[0-9a-fA-F]{1,6}$/.test(hex) ? parseInt(hex, 16) : undefined;
  }
  return NAMED_COLORS[value];
}

/** Translations for `translate` components; the key itself when absent. */
export type Translations = (key: string) => string | undefined;

/**
 * Flattens a stored component (NBT value) into runs. `translations` resolves `translate` keys
 * (the game's language file); without it the `fallback` or the key is shown.
 */
export function flattenComponent(value: NbtValue | undefined, translations?: Translations): TextRun[] {
  const runs: TextRun[] = [];
  visit(value, {}, runs, translations, 0);
  return mergeRuns(runs);
}

/**
 * A component as stored in a sign's `messages` (or `Text1…4`): NBT in 26.x, a JSON string in older
 * saves. A string is taken as JSON only when it starts like JSON (`{`, `[` or `"`) and parses; any
 * other string is literal text.
 */
export function parseStoredComponent(value: NbtValue | undefined): NbtValue | undefined {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!(trimmed.startsWith('{') || trimmed.startsWith('[') || (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2))) return value;
  try {
    return fromJson(JSON.parse(trimmed));
  } catch {
    return value;
  }
}

/** JSON → the NBT-shaped value the flattener reads (numbers and booleans become strings or flags). */
function fromJson(json: unknown): NbtValue {
  if (typeof json === 'string') return json;
  if (typeof json === 'number' || typeof json === 'boolean') return String(json);
  if (Array.isArray(json)) return json.map(fromJson);
  if (json !== null && typeof json === 'object') {
    const out: Record<string, NbtValue> = {};
    for (const [key, v] of Object.entries(json)) {
      if (typeof v === 'boolean') out[key] = v ? 1 : 0;
      else if (v !== null && v !== undefined) out[key] = fromJson(v);
    }
    return out;
  }
  return '';
}

const MAX_DEPTH = 64;

function visit(value: NbtValue | undefined, inherited: TextStyle, out: TextRun[], translations: Translations | undefined, depth: number): void {
  if (value === undefined || depth > MAX_DEPTH) return;
  if (typeof value === 'string') {
    pushFormatted(value, inherited, out);
    return;
  }
  if (typeof value === 'number' || typeof value === 'bigint') {
    pushFormatted(String(value), inherited, out);
    return;
  }
  if (Array.isArray(value)) {
    // A list is its first element with the others appended to it as children.
    if (value.length === 0) return;
    const [first, ...rest] = value;
    if (first !== undefined && typeof first === 'object' && !Array.isArray(first) && !ArrayBuffer.isView(first)) {
      const extra = first['extra'];
      visit({ ...first, extra: [...(Array.isArray(extra) ? extra : []), ...rest] }, inherited, out, translations, depth + 1);
    } else {
      const style = inherited;
      visit(first, style, out, translations, depth + 1);
      for (const child of rest) visit(child, style, out, translations, depth + 1);
    }
    return;
  }
  if (ArrayBuffer.isView(value)) return;

  const style = withStyle(inherited, value);
  const text = contentOf(value, translations, style, out, depth);
  if (text !== undefined) pushFormatted(text, style, out);
  const extra = value['extra'];
  if (Array.isArray(extra)) for (const child of extra) visit(child, style, out, translations, depth + 1);
}

/** The literal content of a compound component; `translate` with arguments pushes its own runs and returns undefined. */
function contentOf(
  value: { readonly [key: string]: NbtValue },
  translations: Translations | undefined,
  style: TextStyle,
  out: TextRun[],
  depth: number,
): string | undefined {
  const text = value['text'];
  if (typeof text === 'string') return text;
  if (typeof text === 'number') return String(text);
  // A compound whose content is under the empty key (lists of mixed types in NBT).
  const empty = value[''];
  if (typeof empty === 'string') return empty;
  const translate = value['translate'];
  if (typeof translate === 'string') {
    const fallback = value['fallback'];
    const pattern = translations?.(translate) ?? (typeof fallback === 'string' ? fallback : translate);
    const args = value['with'];
    if (!Array.isArray(args) || args.length === 0) return pattern.replace(/%%/g, '%');
    // `%s` / `%1$s` substitution, each argument a component in the translate's style.
    let next = 0;
    let last = 0;
    const re = /%(?:(\d+)\$)?([s%])/g;
    for (let m = re.exec(pattern); m !== null; m = re.exec(pattern)) {
      if (m.index > last) pushFormatted(pattern.slice(last, m.index), style, out);
      last = m.index + m[0].length;
      if (m[2] === '%') {
        pushFormatted('%', style, out);
        continue;
      }
      const index = m[1] !== undefined ? Number(m[1]) - 1 : next++;
      visit(args[index], style, out, translations, depth + 1);
    }
    if (last < pattern.length) pushFormatted(pattern.slice(last), style, out);
    return undefined;
  }
  const keybind = value['keybind'];
  if (typeof keybind === 'string') return keybind;
  // score, selector and nbt components are resolved by the server when the sign is edited; what
  // remains unresolved shows nothing.
  return undefined;
}

function withStyle(base: TextStyle, value: { readonly [key: string]: NbtValue }): TextStyle {
  const style: { -readonly [K in keyof TextStyle]: TextStyle[K] } = { ...base };
  const color = value['color'];
  if (typeof color === 'string') {
    const parsed = parseTextColor(color);
    if (parsed !== undefined) style.color = parsed;
  }
  for (const key of ['bold', 'italic', 'underlined', 'strikethrough', 'obfuscated'] as const) {
    const flag = value[key];
    if (typeof flag === 'number') style[key] = flag !== 0;
    else if (typeof flag === 'string') style[key] = flag === 'true' || flag === '1';
  }
  return style;
}

/** Pushes literal text, applying `§` codes. */
function pushFormatted(text: string, base: TextStyle, out: TextRun[]): void {
  if (!text.includes('§')) {
    if (text !== '') out.push({ text, style: base });
    return;
  }
  let style: TextStyle = base;
  let current = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch !== '§') {
      current += ch;
      continue;
    }
    if (i + 1 >= text.length) break;
    if (current !== '') out.push({ text: current, style });
    current = '';
    const code = text[++i]!.toLowerCase();
    const colorIndex = '0123456789abcdef'.indexOf(code);
    if (colorIndex >= 0) style = { color: CODE_COLORS[colorIndex]! };
    else if (code === 'l') style = { ...style, bold: true };
    else if (code === 'o') style = { ...style, italic: true };
    else if (code === 'n') style = { ...style, underlined: true };
    else if (code === 'm') style = { ...style, strikethrough: true };
    else if (code === 'k') style = { ...style, obfuscated: true };
    else if (code === 'r') style = base;
  }
  if (current !== '') out.push({ text: current, style });
}

function sameStyle(a: TextStyle, b: TextStyle): boolean {
  return (
    a.color === b.color &&
    !!a.bold === !!b.bold &&
    !!a.italic === !!b.italic &&
    !!a.underlined === !!b.underlined &&
    !!a.strikethrough === !!b.strikethrough &&
    !!a.obfuscated === !!b.obfuscated
  );
}

function mergeRuns(runs: TextRun[]): TextRun[] {
  const out: TextRun[] = [];
  for (const run of runs) {
    const last = out[out.length - 1];
    if (last !== undefined && sameStyle(last.style, run.style)) out[out.length - 1] = { text: last.text + run.text, style: last.style };
    else out.push(run);
  }
  return out;
}
