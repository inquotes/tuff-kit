import { landscapes, lighting, type Photo } from './photo.ts';
import { nameProblem, slugify } from './workspace/names.ts';

export const orbitFormats = {
  landscape: [1920, 1080], portrait: [1080, 1920], square: [1080, 1080],
} as const;
export const orbitStyles = { cinematic: 'Cinematic', technical: 'Technical' };
export const orbitBackgrounds = { scenic: 'Scenic', grid: 'Site grid', studio: 'Studio', custom: 'Solid color' };
export const orbitFps = 30;
export const orbitLimits = { tilt: [2, 80], zoom: [75, 300], start: [0, 359] } as const;
export const orbitFit = .85;
export interface OrbitFraming {
  tilt?: number;
  zoom?: number;
  start?: number;
}

export interface Orbit extends OrbitFraming {
  finish?: import('./orbitFinish.ts').Finish;
  style: keyof typeof orbitStyles;
  format: keyof typeof orbitFormats;
  seconds: number;
  /** A resolved landscape for scenic orbits, or a flat backdrop. Absence keeps legacy Studio names. */
  background?: 'grid' | 'studio' | 'scenic' | `#${string}`;
  landscape?: Photo['landscape'];
  light?: Photo['light'];
}

export function checkedOrbit(style: string, format: string, seconds: number,
  background = 'studio', location?: string, light?: string, framing: OrbitFraming = {}): Orbit {
  if (typeof style !== 'string' || !Object.hasOwn(orbitStyles, style)) throw Error('Choose cinematic or technical.');
  if (typeof format !== 'string' || !Object.hasOwn(orbitFormats, format)) throw Error('Choose landscape, portrait or square.');
  if (!Number.isInteger(seconds) || seconds < 3 || seconds > 30) throw Error('Choose 3 to 30 whole seconds.');
  const orbit: Orbit = { style: style as Orbit['style'], format: format as Orbit['format'], seconds };
  for (const key of ['tilt', 'zoom', 'start'] as const) {
    const value = framing[key];
    if (value === undefined) continue;
    const [low, high] = orbitLimits[key];
    if (!Number.isInteger(value) || value < low || value > high)
      throw Error(`Choose a whole number from ${low} to ${high} for orbit ${key}.`);
    if (key === 'zoom' && value === 100 || key === 'start' && value === 30) continue;
    orbit[key] = value;
  }
  if (background === 'scenic') {
    if (typeof location !== 'string' || !Object.hasOwn(landscapes, location)) throw Error('Choose one built-in landscape.');
    const preset = (Object.keys(lighting) as Photo['light'][]).find(k => k === light || slugify(k) === light);
    if (light !== undefined && !preset) throw Error('Choose one lighting preset.');
    return { ...orbit, background, landscape: location as Photo['landscape'],
      light: preset ?? (style === 'technical' ? 'Clear day' : 'Golden hour') };
  }
  if (location !== undefined || light !== undefined) throw Error('Locations and lighting require a scenic background.');
  if (background === 'studio') return orbit;
  if (background === 'grid') return { ...orbit, background };
  if (typeof background === 'string' && /^#[a-f0-9]{6}$/i.test(background))
    return { ...orbit, background: background.toLowerCase() as Orbit['background'] };
  throw Error('Choose scenic, grid, studio or a six-digit hex color.');
}

export function orbitFileName({ build, number }: { build: string; number: number }, orbit: Orbit): string {
  if (typeof build !== 'string' || nameProblem(build) || !Number.isSafeInteger(number) || number < 1)
    throw Error('Invalid orbit file name.');
  const { style, format, seconds, background, landscape, light, tilt, zoom, start } =
    checkedOrbit(orbit.style, orbit.format, orbit.seconds, orbit.background, orbit.landscape, orbit.light, orbit);
  const scene = landscape && light ? landscape + '_' + slugify(light) + '_' : background ? background.replace('#', 'rgb-') + '_' : '';
  const framing = (tilt ? 'tilt' + tilt + '_' : '') + (zoom ? 'zoom' + zoom + '_' : '') +
    (start !== undefined ? 'start' + start + '_' : '');
  return 'v' + String(number).padStart(3, '0') + '_' + build + '_orbit_' + style + '_' + scene + format + '_' + framing + seconds + 's.mp4';
}
