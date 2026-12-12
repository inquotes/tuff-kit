/** Dimensions in blocks, in x, y, z order. */
export interface BriefSize {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
}

/** Only axes with a maximum set by the user constrain a Build. */
export type SizeLimit = Partial<BriefSize>;

const axes = ['width', 'height', 'depth'] as const;

/** Keep only supplied axes. No limits means no size field in the Brief. */
export function sizeLimitOf(size: SizeLimit): SizeLimit | undefined {
  const limits: Partial<Record<keyof BriefSize, number>> = {};
  for (const axis of axes) {
    if (size[axis] !== undefined) limits[axis] = size[axis];
  }
  return Object.keys(limits).length === 0 ? undefined : limits;
}

/** Parses a maximum W x H x D, e.g. 9x12x9 or 19 x auto x 20. */
export function parseSize(text: string): SizeLimit | undefined {
  const parts = text.toLowerCase().split(/[x×]/).map((s) => s.trim());
  if (parts.length !== 3) return undefined;
  const size: Partial<Record<keyof BriefSize, number>> = {};
  for (const [i, axis] of axes.entries()) {
    const part = parts[i]!;
    if (part === 'auto') continue;
    const n = Number(part);
    if (!/^\d+$/.test(part) || !Number.isSafeInteger(n) || n < 1) return undefined;
    size[axis] = n;
  }
  return size;
}

export function formatSize(size: SizeLimit, separator?: string): string {
  const parts = axes.map((axis) => size[axis] ?? 'auto');
  return parts.join(separator ?? (parts.includes('auto') ? ' x ' : 'x'));
}
