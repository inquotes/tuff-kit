import { defaults, immersion } from './environment.ts';
import { describe, expect, it } from 'vitest';
import { CollectionSession, collections, fitSaved, generateCollection, savedSettings, scenePlan, shotName, withLighting, type CollectionPlan } from './collections.ts';
import { defaultPhoto, photoExport, photoFileName } from './photo.ts';

const small = [12, 15, 14] as const, large = [51, 17, 23] as const;
const plan: CollectionPlan = { shots: collections.pinterest, locations: ['meadow'], lights: ['auto'], rotations: [0], variations: [0] };

describe('Studio collections', () => {
  it('opens a ready-to-export collection with a different camera and lighting recipe for each angle', () => {
    const session = new CollectionSession();
    const placement = { landscape: 'lake', rotation: 90, east: 4, south: -2, variation: 12 } as const;
    const scene = { ...defaultPhoto(small), ...placement };
    session.populate(small, scenePlan(scene), scene, []);
    expect(session.shots.map(s => s.settings.preset)).toEqual(collections.pinterest);
    expect(session.shots.find(s => s.settings.preset === 'evening')!.settings.light).toBe('Blue hour');
    const light = { light: 'Clear day', sun: 13, elevation: 17, exposure: 4, warmth: 23, fog: 35 } as const;
    for (const shot of session.shots) {
      expect(shot.included).toBe(true);
      expect(shot.settings).toMatchObject(placement);
      const adjusted = withLighting(shot.settings, { ...scene, ...light });
      expect(adjusted).toMatchObject({ ...placement, ...light });
      expect(photoExport(adjusted, small).framing).toBe('standard');
    }
    expect(session.hasUnsavedEdits([])).toBe(false);
  });

  it('isolates edits and export choices by landscape and keeps them across collection changes', () => {
    const session = new CollectionSession();
    const scene = defaultPhoto(small);
    const saved = [{ name: 'meadow-hero', settings: scene }];
    session.populate(small, scenePlan(scene), scene, saved);
    const hero = session.shots[0]!;
    expect(hero.name).not.toBe(saved[0]!.name);
    hero.settings = { ...hero.settings, exposure: 7 };
    hero.included = false;
    expect(session.hasUnsavedEdits(saved)).toBe(true);
    expect(session.shots[1]!.settings.exposure).not.toBe(7);
    const library = { ...scene, terrain: 'courtyard' };
    session.populate(small, scenePlan(library, 'mood'), library, saved);
    expect(session.shots.map(s => s.settings.preset)).toEqual(collections.mood);
    expect(session.shots[0]!.included).toBe(true);
    expect(session.shots[0]!.settings.terrain).toBe('courtyard');
    expect(shotName(session.shots[0]!)).toBe('hero');
    session.populate(small, scenePlan(scene, 'essentials'), scene, saved);
    expect(session.shots[0]!.settings.exposure).toBe(7);
    expect(session.shots[0]!.included).toBe(false);
    expect(session.hasUnsavedEdits([{ name: hero.name, settings: hero.settings }])).toBe(false);
    hero.settings = hero.initial;
    expect(session.hasUnsavedEdits(saved)).toBe(false);
  });

  it('fits seven distinct shots to each orientation and preserves custom cameras across Versions', () => {
    const jobs = generateCollection(small, { ...plan, rotations: [0,90,180,270] });
    expect(new Set(jobs.map(j => j.name)).size).toBe(28);
    for (const j of jobs) {
      const saved = savedSettings(j.name, { version: 1, size: small, favorite: true, settings: j.settings });
      expect(fitSaved(saved, large).favorite).toBe(true);
      expect(photoExport(fitSaved(saved, large).settings, large).framing).toBe('standard');
      saved.settings.tilt++;
      expect(photoExport(saved.settings, small).framing).toBe('custom');
      expect(fitSaved(saved, large).settings).toEqual(saved.settings);
    }
    expect(jobs.find(j => j.settings.preset === 'detail')!.settings.zoom).toBeLessThan(
      generateCollection(large, plan).find(j => j.settings.preset === 'detail')!.settings.zoom);
  });

  it('combines lights and variations once per fixed location and makes version-first names', () => {
    const jobs = generateCollection(small, { ...plan, locations: ['winter','file:courtyard'], shots: ['hero'],
      lights: ['Clear day','Blue hour'], variations: [0,1] });
    expect(jobs).toHaveLength(6);
    const names = jobs.map(j => photoFileName({ build: 'cabin', number: 3 }, photoExport(j.settings, small, shotName(j))));
    expect(new Set(names).size).toBe(6);
    expect(names).toContain('v003_cabin_courtyard_standard_hero-blue-hour.png');
    expect(names).toContain('v003_cabin_snowy-pines_standard_hero-clear-day-v1.png');
  });

  it('reads legacy photos, rejects invalid input and limits batches', () => {
    const settings = defaultPhoto(small);
    expect(savedSettings('front', { version: 1, settings })).toEqual({ name: 'front', settings });
    for (const patch of [{ rotations: [45] }, { variations: [0,0] }, { locations: ['file:../bad'] },
      { shots: [] }, { locations: Array(18).fill('spruce') }]) expect(() => generateCollection(small, { ...plan, ...patch })).toThrow();
  });
});

it('restores legacy settings, scales water with Build height and retains overrides through presets and refitting', () => {
  const original = defaultPhoto(small);
  const legacy = Object.fromEntries(Object.entries(original).filter(([key]) => !Object.hasOwn(defaults,key)));
  expect(savedSettings('old', { version: 1, settings: legacy }).settings).toEqual({ ...original, ground: 'level' });
  expect(immersion(original)).toBe(0);
  expect(immersion({ ...original, landscape: 'ocean' })).toBe(80);
  expect(immersion({ ...original, landscape: 'ocean', waterline: 0 })).toBe(0);
  const options = { surface: 'sand', ground: 'blend', relief: 44, vegetation: 21, waterline: 132 } as const;
  const scene = { ...original, ...options, landscape: 'ocean' as const };
  for (const job of generateCollection(small, scenePlan(scene), scene)) {
    const photo = savedSettings(job.name, {version:1, settings:job.settings, size:small});
    expect(fitSaved(photo,large).settings).toMatchObject(options);
  }
  for (const patch of [{ground:'maybe'}, {surface:'__proto__'}, {waterline:-2}, {relief:101}, {vegetation:1.5}])
    expect(() => savedSettings('bad',{version:1,settings:{...original,...patch}})).toThrow(/Invalid setting/);
});
