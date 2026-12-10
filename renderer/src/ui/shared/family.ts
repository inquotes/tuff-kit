/**
 * How a Family is drawn as a swatch: its colour, text that stays readable on it, and the `band`
 * (a strip of its members' distinct colours, for a Family whose blocks vary in colour). Pure.
 */

import type { FamilyEntry } from '../../preload/api.ts';

/** Families lighter than this (CIELAB L*) get dark text. */
const LIGHT_VALUE = 62;

export type FamilyLookup = (id: string) => FamilyEntry | undefined;

/** Text colour on the Family's swatch. */
export function familyInk(family: Pick<FamilyEntry, 'value'>): string {
  return family.value > LIGHT_VALUE ? '#111' : '#fff';
}

/** A text shadow colour that keeps the ink readable over the band. */
export function familyHalo(family: Pick<FamilyEntry, 'value'>): string {
  return family.value > LIGHT_VALUE ? 'rgba(255,255,255,.6)' : 'rgba(0,0,0,.7)';
}

/**
 * A CSS gradient with one equal stop per distinct member colour, darkest first; empty when every
 * member has the same colour (one block, or a Family of one look).
 */
export function familyBand(family: Pick<FamilyEntry, 'members'>): string {
  const colors = [...new Set([...family.members].sort((a, b) => a.value - b.value).map((m) => m.color))];
  if (colors.length < 2) return '';
  const step = 100 / colors.length;
  const stops = colors.map((c, i) => `${c} ${round(i * step)}% ${round((i + 1) * step)}%`);
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

/**
 * Family ids sorted dark to light by value. Ids the lookup doesn't know (another Target version,
 * a typo in a Palette file) keep their order and go last.
 */
export function sortByValue(ids: readonly string[], lookup: FamilyLookup): string[] {
  const known = ids.filter((id) => lookup(id) !== undefined);
  const unknown = ids.filter((id) => lookup(id) === undefined);
  known.sort((a, b) => lookup(a)!.value - lookup(b)!.value);
  return [...known, ...unknown];
}

/** Sets the swatch custom properties (`--c`, `--ink`, `--halo`) on an element. */
export function styleSwatch(element: HTMLElement, family: FamilyEntry): void {
  element.style.setProperty('--c', family.color);
  element.style.setProperty('--ink', familyInk(family));
  element.style.setProperty('--halo', familyHalo(family));
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
