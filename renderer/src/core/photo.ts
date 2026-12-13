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
};
export type Photo = { -readonly [K in keyof typeof limits]: number } & {
  landscape: keyof typeof landscapes;
  light: keyof typeof lighting;
};
export interface SavedPhoto { name: string; settings: Photo }

export interface PhotoExport {
  landscape: Photo['landscape'];
  framing: 'standard' | 'custom';
  name: string;
}

/** Compare against this Version's automatic camera, even for a composition saved on another Version. */
export function photoExport(settings: Photo, size: Vec3, name: string = settings.landscape): PhotoExport {
  const base = defaultPhoto(size);
  const camera = ['orbit', 'tilt', 'zoom', 'fov', 'panX', 'panY', 'rotation'] as const;
  const standard = camera.every(key => settings[key] === base[key]);
  return { landscape: settings.landscape, framing: standard ? 'standard' : 'custom', name };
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
  const location = slugify(landscapes[landscape]);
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
  for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
    const [lo, hi] = limits[key];
    const n = input[key];
    if (!Number.isInteger(n) || n < lo || n > hi || (key === 'rotation' && n % 90 !== 0)) throw new Error('Invalid setting for ' + key);
    result[key] = n;
  }
  return result;
}
