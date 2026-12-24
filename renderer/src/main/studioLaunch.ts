import { orbitOptions, parseFinish } from './orbitOptions.ts';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { collections, fitSaved, generateCollection, savedSettings, shotName, type CollectionPlan } from '../core/collections.ts';
import { checkedEnvironment, environmentKeys, type Environment } from '../core/environment.ts';
import { checkedOrbit, orbitFileName, orbitFormats } from '../core/orbit.ts';
import { landscapeLayout } from '../core/landscapes.ts';
import { suggestedLocation } from '../core/location.ts';
import { defaultPhoto, landscapes, lighting, photoExport, photoFileName, photoNameProblem, type Preset } from '../core/photo.ts';
import { buildVolume, parseLitematic } from '../core/schematic/index.ts';
import { nameProblem, parseVersionFileName, slugify } from '../core/workspace/names.ts';
import type { LaunchArgs } from './cli.ts';
import { galleryLocation } from './orbitLocation.ts';
import { readTerrain } from './terrain.ts';

function folder(path: string) {
  if (!lstatSync(path).isDirectory()) throw new Error('Expected a directory without links at ' + path);
}

const split = (text: string) => text.split(',').map(s => s.trim());
const numbers = (text: string) => split(text).map(s => /^\d+$/.test(s) ? Number(s) : NaN);

/** Resolve a batch before starting Electron. No user profile or active Workspace is needed. */
export function studioLaunch(args: readonly string[], cwd: string): LaunchArgs {
  const { values: o } = parseArgs({ args: [...args], options: {
    ...orbitOptions,
    background: { type: 'string' }, orbit: { type: 'string' }, format: { type: 'string' }, seconds: { type: 'string' },
    tilt: { type: 'string' }, zoom: { type: 'string' }, start: { type: 'string' },
    ground: { type: 'string' }, surface: { type: 'string' }, relief: { type: 'string' },
    vegetation: { type: 'string' }, waterline: { type: 'string' },
    studio: { type: 'string' }, version: { type: 'string', default: 'latest' },
    collection: { type: 'string' }, shots: { type: 'string' },
    locations: { type: 'string' }, lights: { type: 'string' }, rotations: { type: 'string' },
    variations: { type: 'string' }, timeout: { type: 'string', default: '600' }, 'client-jar': { type: 'string' },
  } });
  if (!o.studio) throw new Error('Pass the Build directory to --studio.');
  if (o.finish === 'scenic' || o.finish === 'grid') {
    o.background ??= o.finish;
    o.format ??= 'portrait';
  }
  const dir = resolve(cwd, o.studio);
  const build = basename(dir);
  if (nameProblem(build) || basename(dirname(dir)) !== 'builds') throw new Error('Expected a Workspace builds/<build> folder.');
  folder(dirname(dir));
  folder(dir);
  if (o.version !== 'latest' && !/^v?\d+$/.test(o.version)) throw new Error('Choose latest or a Version like v002.');
  const version = o.version.replace(/^v/, '');
  const versions = readdirSync(dir).flatMap(leaf => {
    const parsed = parseVersionFileName(leaf);
    return parsed?.build === build && parsed.kind === 'schematic' && (version === 'latest' || parsed.number === Number(version))
      ? [{ ...parsed, path: join(dir, leaf) }] : [];
  }).sort((a, b) => b.number - a.number);
  let ref, size, suggested: keyof typeof landscapes = 'meadow';
  for (const v of versions) {
    try {
      const file = lstatSync(v.path);
      if (!file.isFile() || file.size > 512 * 1024 * 1024) throw new Error('Invalid Schematic ' + v.path);
      const bytes = readFileSync(v.path);
      const volume = buildVolume(parseLitematic(bytes));
      size = volume.size;
      if (o.background === 'scenic' && (o.locations === undefined || o.locations === 'auto'))
        suggested = galleryLocation(dir, v.number, bytes) ?? suggestedLocation(volume);
      else if (o.locations === 'auto') suggested = suggestedLocation(volume);
      if (size.some(n => n === 0)) throw new Error('Empty Schematic ' + v.path);
      ref = v;
      break;
    } catch (e) {
      if (version !== 'latest') throw e;
      console.warn('Skipping incomplete Version ' + v.path);
    }
  }
  if (!ref || !size) throw new Error('No complete Version found for ' + build + ' (' + o.version + ').');
  const timeoutMs = Number(o.timeout) * 1000;
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647) throw new Error('Invalid timeout.');
  const exports = join(dir, 'exports');
  const dest = join(exports, 'v' + String(ref.number).padStart(3, '0'));
  for (const d of [exports, dest]) if (existsSync(d)) folder(d);
  const clientJarPath = o['client-jar'] ? resolve(cwd, o['client-jar']) : undefined;
  if (o.orbit !== undefined) {
    if ([o.collection, o.shots, o.rotations, o.variations, ...environmentKeys.map(k => o[k])].some(v => v !== undefined))
      throw Error('Photo settings cannot be combined with --orbit.');
    const location = o.background === 'scenic' && (o.locations === undefined || o.locations === 'auto') ? suggested : o.locations;
    const framing = Object.fromEntries((['tilt', 'zoom', 'start'] as const).flatMap(key =>
      o[key] === undefined ? [] : [[key, o[key].trim() ? Number(o[key]) : NaN]]));
    const orbit = checkedOrbit(o.orbit, o.format ?? 'landscape', Number(o.seconds ?? 15), o.background, location, o.lights, framing);
    const finish = parseFinish(o, cwd, build, orbit);
    if (finish) orbit.finish = finish;
    const [width, height] = orbitFormats[orbit.format];
    const renders = [{ view: undefined, out: join(dest, orbitFileName(ref, orbit)) }];
    return { schematicPath: ref.path, clientJarPath, shot: { renders, width, height, transparent: false, timeoutMs, orbit } };
  }
  if (Object.keys(orbitOptions).some(key => Object.hasOwn(o, key))) throw Error('Video finishing options require --orbit.');
  if ([o.format, o.seconds, o.background, o.tilt, o.zoom, o.start].some(value => value !== undefined))
    throw Error('--background, --format, --seconds, --tilt, --zoom and --start require --orbit.');
  const collection = o.collection ?? 'pinterest';
  const jobs = [];
  if (collection === 'saved' || collection === 'favorites') {
    if (o.locations || o.lights || o.rotations || o.variations || environmentKeys.some(key => o[key] !== undefined)) throw new Error('Saved photos already specify their environment.');
    const photos = join(dir, 'photos');
    folder(photos);
    const names = o.shots ? split(o.shots) : readdirSync(photos).filter(s => s.endsWith('.json')).map(s => s.slice(0, -5)).sort();
    for (const name of names) {
      if (photoNameProblem(name)) throw new Error('Invalid saved name ' + name);
      const file = join(photos, name + '.json');
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.size > 65536) throw new Error('Invalid photo file ' + file);
      const photo = savedSettings(name, JSON.parse(readFileSync(file, 'utf8')));
      if (collection === 'saved' || photo.favorite) jobs.push(fitSaved(photo, size));
    }
  } else {
    if (!Object.hasOwn(collections, collection)) throw new Error('Unknown collection ' + collection);
    const plan: CollectionPlan = {
      shots: o.shots ? split(o.shots) as Preset[] : collections[collection as keyof typeof collections],
      locations: o.locations === 'auto' ? [suggested] : o.locations === 'all' ? Object.keys(landscapes) :
        split(o.locations ?? 'meadow').map(key => key.replace(/^library\//, 'file:')),
      lights: split(o.lights ?? 'auto').map(key => {
        if (key === 'auto') return key;
        const light = (Object.keys(lighting) as (keyof typeof lighting)[]).find(k => k === key || slugify(k) === key);
        if (!light) throw new Error('Unknown lighting preset ' + key);
        return light;
      }),
      rotations: numbers(o.rotations ?? '0'), variations: numbers(o.variations ?? '0'),
    };
    const options: Partial<Environment> = {};
    for (const key of environmentKeys) {
      const arg = o[key];
      if (arg === undefined) continue;
      if (key === 'ground' || key === 'surface') Object.assign(options, { [key]: arg });
      else options[key] = /^-?\d+$/.test(arg) ? Number(arg) : NaN;
    }
    jobs.push(...generateCollection(size, plan, { ...defaultPhoto(size), ...checkedEnvironment(options) }));
  }
  if (!jobs.length) throw new Error('No photographs match the request.');
  for (const job of jobs) if (!job.settings.terrain) landscapeLayout(size, job.settings);
  const library = [...new Set(jobs.flatMap(j => j.settings.terrain ? [j.settings.terrain] : []))]
    .map(name => readTerrain(dirname(dirname(dir)), name));
  const renders = jobs.map(j => ({ view: undefined, out: join(dest, photoFileName(ref, photoExport(j.settings, size, shotName(j)))) }));
  return { schematicPath: ref.path, clientJarPath,
    shot: { renders, width: 1000, height: 1500, transparent: false, timeoutMs, studio: { jobs, library } } };
}
