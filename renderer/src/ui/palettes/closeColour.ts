/**
 * "Close in colour": the Families that look most like one Family, for the picker's detail column.
 * Pure.
 *
 * Distance is CIE76 ΔE between the Families' colours, rebuilt in CIELAB from value (L*), chroma
 * and hue angle, so greys (whose hue angle means nothing) compare by value and chroma alone. A
 * one-block Family is pushed back a little, since a Palette is mostly built from Families that
 * come in shapes.
 */

import type { FamilyEntry } from '../../preload/api.ts';
import { isOneBlock } from './pickerModel.ts';

/** Added to the distance of a one-block Family (ΔE units). */
export const ONE_BLOCK_PENALTY = 4;

type Look = Pick<FamilyEntry, 'value' | 'chroma' | 'hue'>;

/** CIE76 ΔE between two looks given as L*, C*, h°. */
export function colourDistance(a: Look, b: Look): number {
  const ra = (a.hue * Math.PI) / 180;
  const rb = (b.hue * Math.PI) / 180;
  const da = a.chroma * Math.cos(ra) - b.chroma * Math.cos(rb);
  const db = a.chroma * Math.sin(ra) - b.chroma * Math.sin(rb);
  const dl = a.value - b.value;
  return Math.sqrt(dl * dl + da * da + db * db);
}

/** The `count` Families nearest `target` among `candidates` (the target itself left out), nearest first. */
export function closeInColour(target: FamilyEntry, candidates: readonly FamilyEntry[], count = 12): FamilyEntry[] {
  return candidates
    .filter((f) => f.id !== target.id)
    .map((f) => ({ f, d: colourDistance(target, f) + (isOneBlock(f) ? ONE_BLOCK_PENALTY : 0) }))
    .sort((a, b) => a.d - b.d || a.f.id.localeCompare(b.f.id))
    .slice(0, count)
    .map((x) => x.f);
}
