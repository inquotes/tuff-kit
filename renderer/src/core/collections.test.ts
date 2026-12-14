import { describe, expect, it } from 'vitest';
import { collections, fitSaved, generateCollection, savedSettings, shotName, type CollectionPlan } from './collections.ts';
import { defaultPhoto, photoExport, photoFileName } from './photo.ts';

const small = [12, 15, 14] as const, large = [51, 17, 23] as const;
const plan: CollectionPlan = { shots: collections.pinterest, locations: ['meadow'], lights: ['auto'], rotations: [0], variations: [0] };

describe('Studio collections', () => {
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
