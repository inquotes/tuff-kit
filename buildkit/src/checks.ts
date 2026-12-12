/**
 * The hard checks every save runs: only the Palette's Families, inside the Brief's size limit,
 * nothing floating. Positions in messages are in the build script's own coordinates.
 */

import type { Catalog } from '../../renderer/src/core/catalog/index.ts';
import { formatSize, type BriefSize, type SizeLimit } from '../../renderer/src/core/workspace/size.ts';
import type { FinalState } from './finish.ts';
import { comparePos, formatPos, key, STEP, unkey } from './grid.ts';
import type { Pos } from './materials.ts';

export type CheckName = 'palette' | 'size' | 'floating';

export interface CheckResult {
  readonly name: CheckName;
  readonly ok: boolean;
  /** One line saying what was found. */
  readonly message: string;
}

export interface PaletteRules {
  readonly name: string;
  readonly families: readonly string[];
  readonly strict: boolean;
}

export interface Bounds {
  /** Minimum corner in script coordinates. */
  readonly min: Pos;
  readonly max: Pos;
  /** W x H x D: x, y, z extents in blocks. */
  readonly size: BriefSize;
}

export function boundsOf(positions: Iterable<Pos>): Bounds | undefined {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let any = false;
  for (const p of positions) {
    any = true;
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a]!, p[a]!);
      max[a] = Math.max(max[a]!, p[a]!);
    }
  }
  if (!any) return undefined;
  return {
    min: [min[0]!, min[1]!, min[2]!],
    max: [max[0]!, max[1]!, max[2]!],
    size: { width: max[0]! - min[0]! + 1, height: max[1]! - min[1]! + 1, depth: max[2]! - min[2]! + 1 },
  };
}

/** Block counts by Family, most first (ties by ID). */
export function countByFamily(catalog: Catalog, states: ReadonlyMap<string, FinalState>): [family: string, count: number][] {
  const counts = new Map<string, number>();
  for (const s of states.values()) {
    const family = catalog.blocks[s.id]?.family ?? '?';
    counts.set(family, (counts.get(family) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** Block counts by block ID (without `minecraft:`), most first. */
export function countByBlock(states: ReadonlyMap<string, FinalState>): [block: string, count: number][] {
  const counts = new Map<string, number>();
  for (const s of states.values()) {
    const id = s.id.replace(/^minecraft:/, '');
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/**
 * Only the Palette's Families. Air is always allowed (and never placed). With `strict: false`,
 * other Families pass as bridging blocks and are listed with their counts; with `strict: true`
 * any other Family fails.
 */
export function checkPalette(byFamily: readonly (readonly [string, number])[], palette: PaletteRules): CheckResult & { readonly others: readonly (readonly [string, number])[] } {
  const allowed = new Set(palette.families);
  const others = byFamily.filter(([f]) => !allowed.has(f));
  const list = others.map(([f, n]) => `${f} ${n}`).join(', ');
  if (others.length === 0) return { name: 'palette', ok: true, message: `every block is from the ${palette.name} Palette`, others };
  if (palette.strict) {
    return { name: 'palette', ok: false, message: `Families not in the ${palette.name} Palette (strict: true allows none): ${list}`, others };
  }
  return { name: 'palette', ok: true, message: `bridging blocks from outside the ${palette.name} Palette (allowed, strict: false): ${list}`, others };
}

/** The bounding box of every placed block fits the Brief's W x H x D (x, y, z; never rotated). */
export function checkSize(bounds: Bounds, limit?: SizeLimit): CheckResult {
  const s = bounds.size;
  const sizeText = formatSize(s, ' x ');
  if (limit === undefined) return { name: 'size', ok: true, message: `${sizeText} (W x H x D), no size limits in the Brief` };
  const limitText = formatSize(limit, ' x ');
  const over: string[] = [];
  const axes = [
    ['width', 'x', 0],
    ['height', 'y', 1],
    ['depth', 'z', 2],
  ] as const;
  for (const [name, axis, a] of axes) {
    const max = limit[name];
    if (max !== undefined && s[name] > max) over.push(`${name} ${s[name]} > ${max} (${axis} ${bounds.min[a]}..${bounds.max[a]})`);
  }
  if (over.length === 0) return { name: 'size', ok: true, message: `${sizeText} (W x H x D) fits the Brief's ${limitText}` };
  return { name: 'size', ok: false, message: `${sizeText} (W x H x D) is bigger than the Brief's ${limitText}: ${over.join(', ')}` };
}

/**
 * Nothing floating: every block is joined to the ground through other blocks, face to face
 * (sharing an edge or a corner does not count). The ground is the lowest layer of placed blocks;
 * every block in it counts as standing on the ground.
 */
export function checkFloating(states: ReadonlyMap<string, FinalState>, bounds: Bounds): CheckResult & { readonly groups: readonly { count: number; min: Pos; max: Pos }[] } {
  const groundY = bounds.min[1];
  const seen = new Set<string>();
  const queue: string[] = [];
  for (const k of states.keys()) {
    if (unkey(k)[1] === groundY) {
      seen.add(k);
      queue.push(k);
    }
  }
  const neighbours = Object.values(STEP);
  const flood = (start: string[], into: Set<string>): string[] => {
    const found: string[] = [];
    for (let i = 0; i < start.length; i++) {
      const k = start[i]!;
      found.push(k);
      const p = unkey(k);
      for (const s of neighbours) {
        const n = key([p[0] + s[0], p[1] + s[1], p[2] + s[2]]);
        if (states.has(n) && !into.has(n)) {
          into.add(n);
          start.push(n);
        }
      }
    }
    return found;
  };
  flood(queue, seen);

  const groups: { count: number; min: Pos; max: Pos }[] = [];
  const loose = [...states.keys()].filter((k) => !seen.has(k)).map(unkey).sort(comparePos);
  for (const p of loose) {
    const k = key(p);
    if (seen.has(k)) continue;
    seen.add(k);
    const members = flood([k], seen).map(unkey);
    const b = boundsOf(members)!;
    groups.push({ count: members.length, min: b.min, max: b.max });
  }
  if (groups.length === 0) return { name: 'floating', ok: true, message: `nothing floating (ground: y=${groundY})`, groups };
  const total = groups.reduce((a, g) => a + g.count, 0);
  const shown = groups
    .slice(0, 5)
    .map((g) => (g.count === 1 ? `1 block at ${formatPos(g.min)}` : `${g.count} blocks in ${formatPos(g.min)}..${formatPos(g.max)}`))
    .join('; ');
  const more = groups.length > 5 ? `; and ${groups.length - 5} more groups` : '';
  return {
    name: 'floating',
    ok: false,
    message: `${total} block${total === 1 ? ' is' : 's are'} not joined to the ground (y=${groundY}) through other blocks: ${shown}${more}`,
    groups,
  };
}
