import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Orbit } from '../core/orbit.ts';
import { finishChoices, finishPreset, finishScene, maxWavBytes, musicChoices, type Finish } from '../core/orbitFinish.ts';

const string = { type: 'string' } as const;
export const orbitOptions = {
  finish: string, music: string, wav: string, variation: string, volume: string, ambience: string,
  brand: string, position: string, 'brand-size': string, opacity: string, title: string, facts: string, cta: string,
};
type Values = Partial<Record<keyof typeof orbitOptions, string>>;

function option<T extends string>(value: string, choices: Record<T, unknown>, label: string): T {
  if (!Object.hasOwn(choices, value)) throw Error('Unknown ' + label + '. Choose ' + Object.keys(choices).join(', ') + '.');
  return value as T;
}

function integer(raw: string, min: number, max: number, label: string) {
  if (!/^\d+$/.test(raw) || Number(raw) < min || Number(raw) > max)
    throw Error(label + ' must be a whole number from ' + min + ' to ' + max + '.');
  return Number(raw);
}

export function parseFinish(o: Values, cwd: string, build: string, orbit: Orbit): Finish | undefined {
  if (!Object.keys(orbitOptions).some(key => o[key as keyof Values] !== undefined)) return;
  const { sound, graphics } = finishPreset(option(o.finish ?? 'clean', finishChoices, 'finish'));
  if (o.music !== undefined) sound.music = option(o.music, musicChoices, 'music');
  if (o.wav !== undefined) {
    if (o.music !== undefined && o.music !== 'custom') throw Error('Use --wav by itself or with --music custom.');
    const file = resolve(cwd, o.wav);
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > maxWavBytes) throw Error('Choose a WAV file up to 32 MiB.');
    sound.wav = new Uint8Array(readFileSync(file));
    sound.music = 'custom';
  }
  if (sound.music === 'custom' && !sound.wav) throw Error('Select a WAV file with --wav.');
  sound.variation = o.variation === undefined ? 0 : integer(o.variation, 1, 3, 'Variation');
  if (o.volume !== undefined) sound.volume = integer(o.volume, 0, 100, 'Volume') / 100;
  if (o.ambience !== undefined) sound.ambience = integer(o.ambience, 0, 100, 'Ambience') / 100;
  if (o.position !== undefined) graphics.position = option(o.position, { left: 1, center: 1, right: 1 }, 'position');
  if (o['brand-size'] !== undefined) graphics.size = integer(o['brand-size'], 60, 150, 'Brand size') / 100;
  if (o.opacity !== undefined) graphics.opacity = integer(o.opacity, 0, 100, 'Opacity') / 100;
  for (const field of ['brand', 'title', 'facts', 'cta'] as const) {
    const text = o[field];
    if (text !== undefined) graphics[field] = text === 'off' ? '' : text;
  }
  return { sound, graphics, key: build, scene: finishScene(orbit) };
}
