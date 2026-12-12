/**
 * What the Family picker shows: which Families pass the search and the filters, and how they are
 * grouped for the sort chosen. Pure; the grid (picker.ts) only draws the groups it gets.
 *
 *   const index = indexFamilies(listing.families);
 *   const { groups, shown } = pickFamilies(index, filters);
 */

import type { FamilyEntry } from '../../preload/api.ts';
import type { Shape } from '../../core/catalog/types.ts';

export type SortKey = 'hue' | 'value' | 'name';
/** One-block Families (a single block, no shapes): shown with the rest, hidden, or shown alone. */
export type OneBlockMode = 'all' | 'hide' | 'only';
export type SwatchSize = 'swatch' | 'tile';

export interface PickerFilters {
  readonly query: string;
  readonly sort: SortKey;
  /** The Family must have every one of these shapes. */
  readonly shapes: readonly Shape[];
  readonly oneBlock: OneBlockMode;
  /** Include Families without a cube-shaped block, such as candles and fungi. */
  readonly details: boolean;
  /** Show technical Families (air, barrier, fluids, portals, command blocks…). */
  readonly technical: boolean;
}

export const DEFAULT_FILTERS: PickerFilters = { query: '', sort: 'hue', shapes: [], oneBlock: 'all', details: false, technical: false };

/** The "has" chips, in the order shown: the shapes a builder asks for. */
export const SHAPE_CHIPS: readonly Shape[] = ['stairs', 'slab', 'wall', 'pillar', 'fence', 'door', 'trapdoor', 'pane', 'carpet', 'leaves'];

/**
 * Families that aren't building material: invisible or operator-only blocks, fluids, fire, portals
 * and spawners. The catalog has no such notion (nothing in the game files says "technical"), so
 * it is this hand-kept list of Family ids; ids a Target version doesn't have are simply never hit.
 */
const TECHNICAL: ReadonlySet<string> = new Set([
  'air', 'cave_air', 'void_air', 'barrier', 'light', 'structure_void', 'structure_block', 'jigsaw', 'test_block', 'test_instance_block',
  'command_block', 'chain_command_block', 'repeating_command_block', 'end_portal', 'end_gateway', 'nether_portal', 'moving_piston',
  'piston_head', 'fire', 'soul_fire', 'water', 'lava', 'bubble_column', 'spawner', 'trial_spawner',
]);

export function isTechnical(family: Pick<FamilyEntry, 'id'>): boolean {
  return TECHNICAL.has(family.id);
}

/** A Family of a single block (no stairs, slabs or other shapes of it). */
export function isOneBlock(family: Pick<FamilyEntry, 'members'>): boolean {
  return family.members.length <= 1;
}

/** A Family with what the filters need worked out once. */
export interface IndexedFamily {
  readonly family: FamilyEntry;
  /** Lowercase name, id (also with spaces for underscores) and every member's name. */
  readonly text: string;
  readonly oneBlock: boolean;
  readonly hasCube: boolean;
  readonly technical: boolean;
}

export function indexFamilies(families: readonly FamilyEntry[]): IndexedFamily[] {
  return families.map((family) => ({
    family,
    text: [family.name, family.id, family.id.replaceAll('_', ' '), ...family.members.map((m) => m.name)].join('\n').toLowerCase(),
    oneBlock: isOneBlock(family),
    hasCube: family.shapes.some((shape) => shape === 'full' || shape === 'pillar' || shape === 'leaves'),
    technical: isTechnical(family),
  }));
}

/** The search's words: lowercase, split on spaces; a Family matches when its text holds every one. */
export function queryWords(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter((w) => w !== '');
}

/** The grid and color suggestions share these limits. Technical Families have their own opt-in. */
export function isVisible(entry: IndexedFamily, filters: PickerFilters): boolean {
  return entry.technical ? filters.technical : entry.hasCube || filters.details;
}

export function matches(entry: IndexedFamily, filters: PickerFilters, words: readonly string[]): boolean {
  if (!isVisible(entry, filters)) return false;
  if (filters.oneBlock === 'hide' && entry.oneBlock) return false;
  if (filters.oneBlock === 'only' && !entry.oneBlock) return false;
  for (const shape of filters.shapes) if (!entry.family.shapes.includes(shape)) return false;
  for (const word of words) if (!entry.text.includes(word)) return false;
  return true;
}

/** A member block the search names (all its words in the block's name), to pick it out in the detail. */
export function memberMatches(memberName: string, words: readonly string[]): boolean {
  if (words.length === 0) return false;
  const name = memberName.toLowerCase();
  return words.every((w) => name.includes(w));
}

export interface FamilyGroup {
  readonly key: string;
  /** Empty for the one group of the name sort. */
  readonly label: string;
  readonly families: readonly FamilyEntry[];
}

/** Below this CIELAB chroma a Family reads as gray, white or black, whatever its hue angle. */
export const NEUTRAL_CHROMA = 9;

/**
 * Hue groups by CIELAB hue angle. Browns are not a hue: they are dark, muted oranges and yellows
 * (spruce sits at 73°, next to yellow concrete at 80°), so they get their own group, taken out of
 * the warm hues before those are split. Wraps at 360.
 */
const HUE_GROUPS: readonly { key: string; label: string; from: number; to: number }[] = [
  { key: 'reds', label: 'Reds & pinks', from: 345, to: 40 },
  { key: 'oranges', label: 'Oranges', from: 40, to: 75 },
  { key: 'yellows', label: 'Yellows', from: 75, to: 100 },
  { key: 'greens', label: 'Greens', from: 100, to: 170 },
  { key: 'cyans', label: 'Cyans & teals', from: 170, to: 230 },
  { key: 'blues', label: 'Blues', from: 230, to: 290 },
  { key: 'purples', label: 'Purples & magentas', from: 290, to: 345 },
];
/** A warm hue this muted and this dark is a brown (woods, dirt, terracotta, mud). */
const BROWN = { from: 40, to: 100, maxChroma: 36, maxValue: 65 };

const VALUE_BANDS: readonly (readonly [number, number])[] = [[0, 20], [20, 35], [35, 50], [50, 65], [65, 80], [80, 100]];

function inHue(hue: number, from: number, to: number): boolean {
  return from > to ? hue >= from || hue < to : hue >= from && hue < to;
}

export function isNeutral(family: Pick<FamilyEntry, 'chroma'>): boolean {
  return family.chroma < NEUTRAL_CHROMA;
}

export function isBrown(family: Pick<FamilyEntry, 'chroma' | 'hue' | 'value'>): boolean {
  return !isNeutral(family) && inHue(family.hue, BROWN.from, BROWN.to) && family.chroma < BROWN.maxChroma && family.value < BROWN.maxValue;
}

/** Which hue group a Family is in. */
export function hueGroupOf(family: Pick<FamilyEntry, 'chroma' | 'hue' | 'value'>): string {
  if (isNeutral(family)) return 'neutrals';
  if (isBrown(family)) return 'browns';
  return HUE_GROUPS.find((g) => inHue(family.hue, g.from, g.to))?.key ?? 'reds';
}

const byValue = (a: FamilyEntry, b: FamilyEntry): number => a.value - b.value || a.id.localeCompare(b.id);

/** Groups Families for a sort; within a group, dark to light (or by name). Empty groups are left out. */
export function groupFamilies(families: readonly FamilyEntry[], sort: SortKey): FamilyGroup[] {
  if (sort === 'name') {
    const sorted = [...families].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return sorted.length === 0 ? [] : [{ key: 'all', label: '', families: sorted }];
  }
  let groups: { key: string; label: string; families: FamilyEntry[] }[];
  if (sort === 'value') {
    groups = VALUE_BANDS.map(([from, to], i) => ({
      key: `value-${from}`,
      label: `Value ${from}–${to}`,
      families: families.filter((f) => f.value >= from && (f.value < to || i === VALUE_BANDS.length - 1)),
    }));
  } else {
    const order = ['neutrals', 'reds', 'oranges', 'browns', 'yellows', 'greens', 'cyans', 'blues', 'purples'];
    const labels: Record<string, string> = { neutrals: 'Neutrals (grays, whites, blacks)', browns: 'Browns', ...Object.fromEntries(HUE_GROUPS.map((g) => [g.key, g.label])) };
    const buckets = new Map<string, FamilyEntry[]>(order.map((k) => [k, []]));
    for (const f of families) buckets.get(hueGroupOf(f))!.push(f);
    groups = order.map((key) => ({ key, label: labels[key]!, families: buckets.get(key)! }));
  }
  return groups.filter((g) => g.families.length > 0).map((g) => ({ ...g, families: [...g.families].sort(byValue) }));
}

/**
 * Families an id the listing doesn't know may have meant (`nether_bricks` → Nether Brick): those
 * whose names, ids or blocks hold every word of it, with a plural `s` dropped. Technical ones last.
 */
export function suggestionsFor(unknownId: string, index: readonly IndexedFamily[], count = 6): FamilyEntry[] {
  const words = unknownId
    .toLowerCase()
    .split(/[_\s]+/)
    .filter((w) => w !== '')
    .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w));
  if (words.length === 0) return [];
  return index
    .filter((e) => words.every((w) => e.text.includes(w)))
    .sort((a, b) => Number(a.technical) - Number(b.technical) || a.family.id.length - b.family.id.length || a.family.id.localeCompare(b.family.id))
    .slice(0, count)
    .map((e) => e.family);
}

export interface Picked {
  readonly groups: readonly FamilyGroup[];
  /** Families shown in all groups. */
  readonly shown: number;
}

export function pickFamilies(index: readonly IndexedFamily[], filters: PickerFilters): Picked {
  const words = queryWords(filters.query);
  const families = index.filter((e) => matches(e, filters, words)).map((e) => e.family);
  return { groups: groupFamilies(families, filters.sort), shown: families.length };
}
