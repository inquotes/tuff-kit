import { afterEach, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { zipSync, strToU8 } from 'fflate';
import { litematic, type TestRegion } from '../../core/schematic/test-litematic.ts';
import { openSource, pinSource, readDraft } from './source.ts';
import { startDraft } from './prepare.ts';
import { publicationPrompt } from './guidance.ts';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function fixture(dataVersion=5023) {
  const root = await mkdtemp(join(tmpdir(), 'publication-'));
  roots.push(root);
  const dir = join(root, '3-huts');
  await mkdir(dir);
  const jar = join(root, 'client.jar');
  await writeFile(jar, zipSync({'version.json': strToU8('{"id":"26.3","world_version":5023}')}));
  const region: TestRegion = { name: 'floor', position: [0,0,0], size: [2,1,1], table: [{name:'minecraft:air'}, {name:'minecraft:stone'}], cells:[1,1] };
  const bytes = litematic([region, {...region, name:'air', cells:[1,0]}], {name:'3 Huts v001',dataVersion});
  const file = join(dir, '3-huts_v001.litematic');
  await writeFile(file, bytes);
  return {dir, jar, file, bytes};
}

it('explains a mismatched client and only starts a draft with matching game files', async () => {
  const {dir,file,jar} = await fixture(5136);
  await expect(startDraft(file,1,{selected:jar})).rejects.toMatchObject({
    requirement:'Minecraft Java 26.4',message:expect.stringContaining('26.3'),
  });
  expect(await readDraft(dir)).toBeUndefined();
  await writeFile(jar, zipSync({'version.json': strToU8('{"id":"26.4","world_version":5136}')}));
  expect((await startDraft(file,1,{selected:jar})).java).toBe('26.4');
  await rm(jar);
  await expect(startDraft(file,1)).rejects.toMatchObject({requirement:'Minecraft Java 26.4'});
});

it('chooses a valid permanent ID, gives the agent an exact pin and requires an explicit Version switch', async () => {
  const {file,jar,dir} = await fixture();
  const source = await startDraft(file,1,{client:jar});
  expect(source.draft.id).toBe('build-3-huts');
  const prompt = publicationPrompt(source);
  for (const term of [dir,source.sha256,'v001','writing.json','materials.json','Studio','review()','Never run a Build'])
    expect(prompt).toContain(term);
  await expect(startDraft(file,2,{client:jar})).rejects.toThrow(/Version changed/);
  expect((await openSource(dir)).version).toBe('v001');
});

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
