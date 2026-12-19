import { afterEach, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { zipSync, strToU8 } from 'fflate';
import { litematic, type TestRegion } from '../../core/schematic/test-litematic.ts';
import { openSource, pinSource } from './source.ts';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'publication-'));
  roots.push(root);
  const dir = join(root, '3-huts');
  await mkdir(dir);
  const jar = join(root, 'client.jar');
  await writeFile(jar, zipSync({'version.json': strToU8('{"id":"26.3","world_version":5023}')}));
  const region: TestRegion = { name: 'floor', position: [0,0,0], size: [2,1,1], table: [{name:'minecraft:air'}, {name:'minecraft:stone'}], cells:[1,1] };
  const bytes = litematic([region, {...region, name:'air', cells:[1,0]}], {name:'3 Huts v001'});
  const file = join(dir, '3-huts_v001.litematic');
  await writeFile(file, bytes);
  return {dir, jar, file, bytes};
}

it('pins a stable ID and counts merged cells, even after another Version arrives', async () => {
  const {dir, jar, bytes} = await fixture();
  await expect(pinSource(dir, 1, '26.3', jar)).rejects.toThrow(/ID/);
  await pinSource(dir, 1, '26.3', jar, 'three-huts');
  await writeFile(join(dir, '3-huts_v002.litematic'), bytes);
  for (let i = 0; i < 2; i++) {
    const { draft, warnings } = await openSource(dir);
    expect(draft).toMatchObject({format:1,id:'three-huts',revision:1,schematic:{version:'v001',width:2,blocks:1}});
    expect(warnings.join(' ')).toMatch(/notes/);
  }
});

it('rejects missing, incomplete, conflicting and silently replaced sources', async () => {
  const {dir, jar, file, bytes} = await fixture();
  await expect(pinSource(dir, 2, '26.3', jar, 'three')).rejects.toThrow(/v002/);
  await expect(pinSource(dir, 1, '26.4', jar, 'three')).rejects.toThrow(/26.4/);
  await pinSource(dir, 1, '26.3', jar, 'three');
  await writeFile(file, bytes.slice(0, -1));
  await expect(openSource(dir)).rejects.toThrow(/incomplete/);
  const changed = bytes.slice();
  changed[4] = changed[4]! ^ 1;
  await writeFile(file, changed);
  await expect(pinSource(dir, 1, '26.3', jar)).rejects.toThrow(/new Version/);
  await writeFile(file, bytes);
  await writeFile(join(dir, '3-huts_v001.notes.md'), '- Blocks: 2');
  await expect(openSource(dir)).rejects.toThrow(/v001.*notes/);
});
