import { checkedPhoto, defaultPhoto, landscapes, lighting, photoNameProblem, presetPhoto, presets, refitPhoto, type Photo, type Preset, type SavedPhoto } from './photo.ts';
import { slugify } from './workspace/names.ts';
import type { Vec3 } from './types.ts';

export const collections = {
  pinterest: Object.keys(presets) as Preset[],
  essentials: ['hero', 'approach', 'exterior', 'detail'],
  mood: ['hero', 'atmosphere', 'evening'],
} satisfies Record<string, Preset[]>;

export const MAX_CANDIDATES = 120;
export interface CollectionPlan {
  shots: Preset[];
  locations: string[];
  lights: (Photo['light'] | 'auto')[];
  rotations: number[];
  variations: number[];
}

export function locationId(photo: Photo): string {
  return photo.terrain ? 'file:' + photo.terrain : photo.landscape;
}
export function locationLabel(photo: Photo): string {
  return photo.terrain ?? landscapes[photo.landscape];
}

export function scenePlan(scene: Photo, collection: keyof typeof collections = 'pinterest'): CollectionPlan {
  return { shots: collections[collection], locations: [locationId(scene)], lights: ['auto'],
    rotations: [scene.rotation], variations: [scene.variation] };
}

export function withLighting(photo: Photo, scene: Photo): Photo {
  const { light, sun, elevation, exposure, fog, warmth } = scene;
  return { ...photo, light, sun, elevation, exposure, fog, warmth };
}

export function sceneShot(preset: Preset, size: Vec3, scene: Photo): Photo {
  return withLighting(presetPhoto(preset, size, scene), scene);
}

export function sameSettings(a: Photo, b: Photo): boolean {
  return a === b || (Object.keys({ ...a, ...b }) as (keyof Photo)[]).every(k => a[k] === b[k]);
}

export interface CollectionShot extends SavedPhoto {
  initial: Photo;
  included: boolean;
}

/** Keep edits per original composition, even when a different set or landscape hides it. */
export class CollectionSession {
  private readonly cache = new Map<string, CollectionShot>();
  private readonly names = new Set<string>();
  shots: CollectionShot[] = [];

  populate(size: Vec3, plan: CollectionPlan, scene: Photo, saved: SavedPhoto[]) {
    for (const photo of saved) this.names.add(photo.name);
    this.shots = generateCollection(size, plan, scene).map(job => {
      const key = JSON.stringify([job.name, job.settings]);
      const existing = this.cache.get(key);
      if (existing) return existing;
      let name = job.name;
      for (let n = 2; this.names.has(name); n++) name = slugify(job.name.slice(0, 59) + '-' + n);
      const shot = { name, settings: job.settings, initial: job.settings, included: true };
      this.cache.set(key, shot);
      this.names.add(name);
      return shot;
    });
  }

  hasName(name: string) { return this.names.has(name); }

  hasUnsavedEdits(saved: SavedPhoto[]) {
    for (const shot of this.cache.values()) {
      if (!sameSettings(shot.settings, shot.initial) &&
        !saved.some(p => p.name === shot.name && sameSettings(p.settings, shot.settings))) return true;
    }
    return false;
  }
}

export function generateCollection(size: Vec3, plan: CollectionPlan, scene = defaultPhoto(size)): SavedPhoto[] {
  const { shots, locations, lights, rotations, variations } = plan;
  const count = shots.length * locations.reduce((n, loc) => n + (loc.startsWith('file:') ? 1 : variations.length), 0) * lights.length * rotations.length;
  if (!count || count > MAX_CANDIDATES) throw new Error('Choose between 1 and ' + MAX_CANDIDATES + ' candidates.');
  const jobs: SavedPhoto[] = [];
  const names = new Set<string>();
  for (const location of locations) for (const variation of location.startsWith('file:') ? [0] : variations) for (const rotation of rotations) {
    const terrain = location.startsWith('file:') ? location.slice(5) : undefined;
    const source = checkedPhoto({ ...scene, landscape: terrain ? 'meadow' : location, terrain, rotation, variation });
    for (const preset of shots) for (const light of lights) {
      if (!Object.hasOwn(presets, preset)) throw new Error('Unknown shot preset ' + preset);
      const settings = presetPhoto(preset, size, source);
      if (light !== 'auto') {
        if (!Object.hasOwn(lighting, light)) throw new Error('Unknown light ' + light);
        Object.assign(settings, { light }, lighting[light]);
      }
      const suffix = [preset, light !== 'auto' && slugify(light),
        !terrain && (variation || variations.length > 1) && 'v' + variation, (rotation || rotations.length > 1) && 'r' + rotation].filter(Boolean).join('-');
      const name = slugify((terrain ? 'file-' + terrain : location).slice(0, 64 - suffix.length - 1) + '-' + suffix);
      if (names.has(name)) throw new Error('Repeated candidate ' + name + '. Choose distinct combinations.');
      names.add(name);
      jobs.push({ name, settings });
    }
  }
  return jobs;
}

export function savedSettings(name: string, data: unknown): SavedPhoto {
  if (photoNameProblem(name) || !data || typeof data !== 'object' || !('version' in data) || data.version !== 1 ||
      !('settings' in data)) throw new Error('Invalid photograph or unsupported format.');
  const photo: SavedPhoto = { name, settings: checkedPhoto(data.settings) };
  // Saved scenes predating terrain fitting always used level clearings.
  if (data.settings && typeof data.settings === 'object' && !('ground' in data.settings)) photo.settings.ground = 'level';
  if ('favorite' in data && data.favorite === true) photo.favorite = true;
  if ('size' in data && Array.isArray(data.size) && data.size.length === 3 && data.size.every(n => Number.isSafeInteger(n) && n > 0)) {
    photo.size = [data.size[0], data.size[1], data.size[2]];
  }
  return photo;
}

export function fitSaved(photo: SavedPhoto, size: Vec3): SavedPhoto {
  if (!photo.size) return photo;
  return { ...photo, settings: refitPhoto(photo.settings, photo.size, size), size };
}

// Candidate IDs include the location to keep gallery selections distinct. The PNG already names it.
export function shotName(photo: SavedPhoto): string {
  const prefix = (photo.settings.terrain ? 'file-' + photo.settings.terrain : photo.settings.landscape) + '-';
  return photo.settings.preset && photo.name.startsWith(prefix + photo.settings.preset) ? photo.name.slice(prefix.length) : photo.name;
}
