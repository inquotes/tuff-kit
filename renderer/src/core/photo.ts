import { nameProblem, slugify } from './workspace/names.ts';
import type { Vec3 } from './types.ts';

export const limits = {
  orbit: [-180, 180], tilt: [2, 38], zoom: [75, 300], fov: [32, 75], panX: [-65, 65], panY: [-65, 65],
  east: [-12, 12], south: [-12, 12], rotation: [0, 270], variation: [0, 99],
  sun: [-180, 180], elevation: [5, 85], fog: [0, 200], exposure: [-15, 15], warmth: [-50, 50],
} as const;

export const lighting = {
  'Golden hour': { sun: -52, elevation: 26, fog: 100, exposure: 0, warmth: 0 },
  'Clear day': { sun: 40, elevation: 62, fog: 65, exposure: 1, warmth: -24 },
  'Misty morning': { sun: 118, elevation: 18, fog: 170, exposure: 2, warmth: -15 },
  'Blue hour': { sun: -108, elevation: 7, fog: 115, exposure: -5, warmth: -34 },
};

export const landscapes = {
  meadow: 'Flower meadow', spruce: 'Spruce forest', cherry: 'Cherry grove',
  lake: 'Lakeside', valley: 'Mountain valley', autumn: 'Autumn woodland',
  winter: 'Snowy pines', desert: 'Desert oasis', garden: 'Lantern garden',
};
export const presets = {
  hero: 'Hero', approach: 'Approach', exterior: 'Exterior', detail: 'Detail',
  atmosphere: 'Atmosphere', evening: 'Low angle', overview: 'Overview',
};
export type Preset = keyof typeof presets;
export type Photo = { -readonly [K in keyof typeof limits]: number } & {
  landscape: keyof typeof landscapes;
  light: keyof typeof lighting;
  preset?: Preset | undefined;
  terrain?: string | undefined;
};
export interface SavedPhoto { name: string; settings: Photo; favorite?: boolean; size?: Vec3 }

export interface PhotoExport {
  landscape: Photo['landscape'];
  framing: 'standard' | 'custom';
  name: string;
  terrain?: string | undefined;
}

/** Compare against this Version's automatic camera, even for a composition saved on another Version. */
export function photoExport(settings: Photo, size: Vec3, name: string = settings.landscape): PhotoExport {
  const base = settings.preset ? presetPhoto(settings.preset, size, settings) : defaultPhoto(size);
  const camera = ['orbit', 'tilt', 'zoom', 'fov', 'panX', 'panY', 'rotation'] as const;
  const standard = camera.every(key => settings[key] === base[key]);
  return { landscape: settings.landscape, framing: standard ? 'standard' : 'custom', name,
    ...(settings.terrain ? { terrain: settings.terrain } : {}) };
}

/** Shared by the Studio preview, the main-process writer and the Viewer save dialog. */
export function photoFileName(ref: { build: string; number: number }, output: PhotoExport, copy = 1): string {
  const { build, number } = ref;
  const { landscape, framing, name } = output;
  if (typeof build !== 'string' || nameProblem(build) || !Number.isSafeInteger(number) || number < 1 ||
      typeof name !== 'string' || photoNameProblem(name) || typeof landscape !== 'string' || !Object.hasOwn(landscapes, landscape) ||
      (framing !== 'standard' && framing !== 'custom') || !Number.isSafeInteger(copy) || copy < 1) {
    throw new Error('Invalid photograph file name.');
  }
  if (output.terrain !== undefined && (typeof output.terrain !== 'string' || photoNameProblem(output.terrain))) throw new Error('Invalid terrain name.');
  const location = output.terrain ?? slugify(landscapes[landscape]);
  const parts = ['v' + String(number).padStart(3, '0'), build, location, framing];
  if (name !== landscape && name !== location) parts.push(name);
  if (copy > 1) parts.push(String(copy).padStart(2, '0'));
  return parts.join('_') + '.png';
}

export function defaultTilt([w, h, d]: Vec3): number {
  return Math.round(5 + Math.max(0, Math.min(5, (Math.max(w, d) / h - 1.5) * 2)));
}

export function defaultPhoto(size: Vec3): Photo {
  return {
    orbit: 27, tilt: defaultTilt(size), zoom: 100, fov: 46, panX: 0, panY: 0,
    east: 0, south: 0, rotation: 0, variation: 0, landscape: 'meadow',
    light: 'Golden hour', ...lighting['Golden hour'],
  };
}

/** Framing is relative to the front of the Build. Keep low elevations on broad facades. */
export function presetPhoto(preset: Preset, size: Vec3, scene: Photo): Photo {
  const base = defaultPhoto(size);
  const broad = Math.max(size[0], size[2]) >= 30;
  const recipes: Record<Preset, Partial<Photo> & { light: Photo['light'] }> = {
    hero: { light: 'Golden hour', orbit: 25, tilt: Math.max(4, base.tilt - 1), zoom: 104 },
    approach: { light: 'Misty morning', orbit: -8, tilt: 2, zoom: 108, fov: 55, sun: -28, fog: 105, exposure: 0 },
    exterior: { light: 'Clear day', orbit: -39, tilt: base.tilt, zoom: 106, sun: -42, exposure: 0 },
    detail: { light: 'Golden hour', orbit: 0, tilt: 3, zoom: broad ? 260 : 195, fov: 39, sun: -24 },
    atmosphere: { light: 'Misty morning', orbit: 36, tilt: base.tilt + 2, zoom: 85, fog: 145, sun: 68, exposure: 0 },
    evening: { light: 'Blue hour', orbit: -19, tilt: Math.max(3, base.tilt - 1), zoom: 106, exposure: -2, warmth: -16 },
    overview: { light: 'Clear day', orbit: 34, tilt: broad ? 24 : 29, zoom: 108, fov: 40, sun: -30, exposure: 0 },
  };
  const recipe = recipes[preset];
  const result = { ...base, ...lighting[recipe.light], ...recipe, preset,
    landscape: scene.landscape, terrain: scene.terrain, east: scene.east, south: scene.south,
    variation: scene.variation, rotation: scene.rotation };
  if (scene.landscape === 'lake' && !scene.terrain && preset === 'hero') {
    Object.assign(result, { orbit: broad ? 13 : -21, tilt: broad ? 4 : 3, zoom: broad ? 106 : 91, panY: broad ? -3 : -11 });
  }
  const turn = (deg: number) => (deg + scene.rotation + 540) % 360 - 180;
  result.orbit = turn(result.orbit);
  result.sun = turn(result.sun);
  return result;
}

/** Refit only untouched preset cameras. Explicit user settings survive a change of Version. */
export function refitPhoto(photo: Photo, from: Vec3, to: Vec3): Photo {
  if (!photo.preset || photoExport(photo, from).framing !== 'standard') return photo;
  const { orbit, tilt, zoom, fov, panX, panY } = presetPhoto(photo.preset, to, photo);
  return { ...photo, orbit, tilt, zoom, fov, panX, panY };
}

export function photoNameProblem(name: string): string | undefined {
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) return 'Choose a different file name.';
  return nameProblem(name);
}

/** Validate both disk and IPC input. Keep the on-disk format independent of editor state. */
export function checkedPhoto(value: unknown): Photo {
  if (!value || typeof value !== 'object') throw new Error('Missing photo settings.');
  const input = value as Photo;
  if (typeof input.landscape !== 'string' || !Object.hasOwn(landscapes, input.landscape) ||
      typeof input.light !== 'string' || !Object.hasOwn(lighting, input.light)) throw new Error('Unknown landscape or lighting.');
  const result = { landscape: input.landscape, light: input.light } as Photo;
  if (input.preset !== undefined) {
    if (typeof input.preset !== 'string' || !Object.hasOwn(presets, input.preset)) throw new Error('Unknown shot preset.');
    result.preset = input.preset;
  }
  if (input.terrain !== undefined) {
    if (typeof input.terrain !== 'string' || photoNameProblem(input.terrain)) throw new Error('Invalid terrain name.');
    result.terrain = input.terrain;
  }
  for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
    const [lo, hi] = limits[key];
    const n = input[key];
    if (!Number.isInteger(n) || n < lo || n > hi || (key === 'rotation' && n % 90 !== 0)) throw new Error('Invalid setting for ' + key);
    result[key] = n;
  }
  return result;
}
