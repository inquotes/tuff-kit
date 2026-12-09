import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { assetPath, memorySource, namespaced, openZip, parseId, readJson, readText, stackSources } from './index.ts';

const text = (bytes: Uint8Array | undefined) => (bytes ? new TextDecoder().decode(bytes) : undefined);

function sampleZip(): Uint8Array {
  return zipSync({
    'assets/minecraft/blockstates/stone.json': [strToU8('{"variants":{}}'), { level: 9 }],
    'assets/minecraft/blockstates/dirt.json': [strToU8('dirt'.repeat(100)), { level: 0 }],
    'assets/minecraft/blockstates/sub/': new Uint8Array(0),
    'assets/minecraft/models/block/stone.json': [strToU8('{}'), { level: 6 }],
    'pack.mcmeta': strToU8('{"pack":{}}'),
  });
}

describe('openZip', () => {
  it('reads stored and deflated entries', () => {
    const zip = openZip(sampleZip(), 'test');
    expect(text(zip.read('assets/minecraft/blockstates/stone.json'))).toBe('{"variants":{}}');
    expect(text(zip.read('assets/minecraft/blockstates/dirt.json'))).toBe('dirt'.repeat(100));
    expect(zip.label).toBe('test');
  });

  it('answers missing paths and skips directories', () => {
    const zip = openZip(sampleZip(), 'test');
    expect(zip.has('nope.json')).toBe(false);
    expect(zip.read('nope.json')).toBeUndefined();
    expect(zip.has('assets/minecraft/blockstates/sub/')).toBe(false);
  });

  it('lists by prefix in sorted order', () => {
    const zip = openZip(sampleZip(), 'test');
    expect(zip.list('assets/minecraft/blockstates/')).toEqual([
      'assets/minecraft/blockstates/dirt.json',
      'assets/minecraft/blockstates/stone.json',
    ]);
    expect(zip.list('assets/minecraft/z')).toEqual([]);
    expect(zip.list('')).toHaveLength(4);
  });

  it('inflates lazily, once per entry', () => {
    const bytes = sampleZip();
    // Corrupt the deflated stream of stone.json: opening must still work.
    const name = strToU8('assets/minecraft/blockstates/stone.json');
    const at = indexOf(bytes, name) + name.length;
    bytes.fill(0xff, at, at + 4);
    const zip = openZip(bytes, 'test');
    expect(text(zip.read('pack.mcmeta'))).toBe('{"pack":{}}');
    expect(() => zip.read('assets/minecraft/blockstates/stone.json')).toThrow();
    const first = zip.read('assets/minecraft/models/block/stone.json');
    expect(zip.read('assets/minecraft/models/block/stone.json')).toBe(first);
  });

  it('rejects data that is not a zip', () => {
    expect(() => openZip(new Uint8Array(100), 'junk')).toThrow(/junk: not a zip/);
  });
});

function indexOf(haystack: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

describe('stackSources', () => {
  const pack = memorySource({ 'a.txt': strToU8('pack'), 'p.txt': strToU8('only pack') }, 'pack');
  const jar = memorySource({ 'a.txt': strToU8('jar'), 'j.txt': strToU8('only jar') }, 'jar');
  const stack = stackSources([pack, jar]);

  it('lets the first source that has a path win', () => {
    expect(text(stack.read('a.txt'))).toBe('pack');
    expect(text(stack.read('j.txt'))).toBe('only jar');
    expect(stack.read('x.txt')).toBeUndefined();
    expect(stack.has('p.txt')).toBe(true);
    expect(stack.has('x.txt')).toBe(false);
  });

  it('lists the union without duplicates', () => {
    expect(stack.list('')).toEqual(['a.txt', 'j.txt', 'p.txt']);
    expect(stack.label).toBe('pack + jar');
  });
});

describe('ids and paths', () => {
  it('maps IDs to paths', () => {
    expect(assetPath('minecraft:block/stone', 'texture')).toBe('assets/minecraft/textures/block/stone.png');
    expect(assetPath('block/stone', 'textureMeta')).toBe('assets/minecraft/textures/block/stone.png.mcmeta');
    expect(assetPath('minecraft:block/stone', 'model')).toBe('assets/minecraft/models/block/stone.json');
    expect(assetPath('stone', 'blockstate')).toBe('assets/minecraft/blockstates/stone.json');
    expect(assetPath('mymod:thing', 'blockstate')).toBe('assets/mymod/blockstates/thing.json');
  });

  it('parses and namespaces IDs', () => {
    expect(parseId('stone')).toEqual({ namespace: 'minecraft', path: 'stone' });
    expect(parseId('mymod:a/b')).toEqual({ namespace: 'mymod', path: 'a/b' });
    expect(namespaced('block/stone')).toBe('minecraft:block/stone');
  });

  it('reads text and JSON', () => {
    const source = memorySource({ 'a.json': strToU8('{"x":1}'), 'bad.json': strToU8('{') }, 'mem');
    expect(readText(source, 'a.json')).toBe('{"x":1}');
    expect(readJson(source, 'a.json')).toEqual({ x: 1 });
    expect(readJson(source, 'missing.json')).toBeUndefined();
    expect(() => readJson(source, 'bad.json')).toThrow(/mem: bad.json is not valid JSON/);
  });
});
