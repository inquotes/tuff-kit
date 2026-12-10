import { describe, expect, it } from 'vitest';
import { FRESH_STORAGE_KEY, FreshVersions } from './freshVersions.ts';
import { memoryStorage, snapshot } from './testing.ts';

describe('FreshVersions', () => {
  it('treats what is in a Workspace seen for the first time as not new', () => {
    const fresh = new FreshVersions(memoryStorage());
    expect(fresh.sync(snapshot('/ws', { cottage: [1, 2] }))).toEqual([]);
    expect(fresh.isNew('/ws', { build: 'cottage', number: 2 })).toBe(false);
    expect(fresh.list('/ws')).toEqual([]);
  });

  it('marks a Version new when it shows up later, until it is seen', () => {
    const fresh = new FreshVersions(memoryStorage());
    fresh.sync(snapshot('/ws', { cottage: [1] }));
    expect(fresh.sync(snapshot('/ws', { cottage: [1, 2], hut: [1] }))).toEqual([
      { build: 'cottage', number: 2 },
      { build: 'hut', number: 1 },
    ]);
    expect(fresh.isNew('/ws', { build: 'cottage', number: 2 })).toBe(true);
    expect(fresh.isNew('/ws', { build: 'cottage', number: 1 })).toBe(false);
    // Reading again changes nothing.
    expect(fresh.sync(snapshot('/ws', { cottage: [1, 2], hut: [1] }))).toEqual([]);
    expect(fresh.markSeen('/ws', { build: 'cottage', number: 2 })).toBe(true);
    expect(fresh.markSeen('/ws', { build: 'cottage', number: 2 })).toBe(false);
    expect(fresh.list('/ws')).toEqual([{ build: 'hut', number: 1 }]);
  });

  it('keeps its lists across restarts, per Workspace', () => {
    const storage = memoryStorage();
    const first = new FreshVersions(storage);
    first.sync(snapshot('/a', { cottage: [1] }));
    first.sync(snapshot('/a', { cottage: [1, 2] }));
    first.sync(snapshot('/b', { tower: [1] }));

    const second = new FreshVersions(storage);
    expect(second.isNew('/a', { build: 'cottage', number: 2 })).toBe(true);
    // Handed back while the app was closed: new at the next launch.
    expect(second.sync(snapshot('/a', { cottage: [1, 2, 3] }))).toEqual([{ build: 'cottage', number: 3 }]);
    // Workspace b was seen before, so its v001 is known, not new.
    expect(second.sync(snapshot('/b', { tower: [1] }))).toEqual([]);
    expect(second.list('/b')).toEqual([]);
  });

  it('forgets a Version that is gone, and one that comes back has arrived again', () => {
    const fresh = new FreshVersions(memoryStorage());
    fresh.sync(snapshot('/ws', { cottage: [1] }));
    fresh.sync(snapshot('/ws', { cottage: [1, 2] }));
    fresh.sync(snapshot('/ws', { cottage: [1] }));
    expect(fresh.list('/ws')).toEqual([]);
    expect(fresh.sync(snapshot('/ws', { cottage: [1, 2] }))).toEqual([{ build: 'cottage', number: 2 }]);
  });

  it('counts an arrival event for a known Version (a Run that wrote over it) as new', () => {
    const fresh = new FreshVersions(memoryStorage());
    fresh.sync(snapshot('/ws', { cottage: [1] }));
    expect(fresh.sync(snapshot('/ws', { cottage: [1] }), [{ build: 'cottage', number: 1 }])).toEqual([{ build: 'cottage', number: 1 }]);
    // An event for a Version not in the read (gone again) is ignored.
    expect(fresh.sync(snapshot('/ws', { cottage: [1] }), [{ build: 'cottage', number: 9 }])).toEqual([]);
  });

  it('starts over from storage it cannot read', () => {
    const storage = memoryStorage({ [FRESH_STORAGE_KEY]: { '/ws': { known: 'nope' } } });
    const fresh = new FreshVersions(storage);
    expect(fresh.sync(snapshot('/ws', { cottage: [1] }))).toEqual([]);
    expect(fresh.list('/ws')).toEqual([]);
  });
});
