import { execFile } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, readlink, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseLitematic } from '../../core/schematic/index.ts';
import type { Brief, Palette } from '../../core/workspace/index.ts';
import {
  buildDir, initWorkspace, nextVersion, readBrief, readBuild, readFeedback, readPalette, readWorkspace, writeBrief, writeFeedback,
  writePalette,
} from './index.ts';

const CHECKOUT = fileURLToPath(new URL('../../../../', import.meta.url));
const run = promisify(execFile);

const palette: Palette = { name: 'tudor-cottage', version: '26.3', families: ['cobblestone', 'spruce'], strict: false };
const brief: Brief = {
  name: 'cottage',
  palette: 'tudor-cottage',
  size: { width: 7, height: 9, depth: 7 },
  style: 'tudor cottage',
  references: ['refs/front.png'],
  body: 'A small cottage.\n',
};

let ws: string;
beforeEach(async () => {
  ws = await mkdtemp(path.join(tmpdir(), 'tuff-kit-ws-'));
});
afterEach(async () => {
  await rm(ws, { recursive: true, force: true });
});

describe('initWorkspace', () => {
  it('creates the folders, package.json and the buildkit link', async () => {
    await initWorkspace(ws, { checkout: CHECKOUT });
    expect((await readdir(ws)).sort()).toEqual(['builds', 'node_modules', 'package.json', 'palettes']);
    const pkg = JSON.parse(await readFile(path.join(ws, 'package.json'), 'utf8'));
    expect(pkg).toEqual({ name: 'tuff-kit-workspace', private: true, type: 'module', dependencies: { buildkit: `link:${path.join(CHECKOUT, 'buildkit')}` } });
    const link = path.join(ws, 'node_modules', 'buildkit');
    expect((await lstat(link)).isSymbolicLink()).toBe(true);
    expect(await readlink(link)).toBe(path.join(CHECKOUT, 'buildkit'));
  });

  it('is safe to run again and keeps other package.json fields', async () => {
    await writeFile(path.join(ws, 'package.json'), JSON.stringify({ name: 'mine', dependencies: { other: '1.0.0' } }));
    await initWorkspace(ws, { checkout: CHECKOUT });
    await initWorkspace(ws, { checkout: CHECKOUT });
    const pkg = JSON.parse(await readFile(path.join(ws, 'package.json'), 'utf8'));
    expect(pkg).toEqual({ name: 'mine', type: 'module', dependencies: { other: '1.0.0', buildkit: `link:${path.join(CHECKOUT, 'buildkit')}` } });
  });

  it('refuses a folder that is not a tuff-kit checkout', async () => {
    await expect(initWorkspace(ws, { checkout: ws })).rejects.toThrow(/is not a tuff-kit checkout/);
  });

  it('lets `node build.ts` in a Build folder import buildkit and write a Version, with no flags', async () => {
    await initWorkspace(ws, { checkout: CHECKOUT });
    const dir = await writeBrief(ws, brief);
    const writer = pathToFileURL(path.join(CHECKOUT, 'renderer/src/core/schematic/index.ts')).href;
    await writeFile(
      path.join(dir, 'build.ts'),
      `import * as buildkit from 'buildkit';
import { writeFileSync } from 'node:fs';
import { writeLitematic, type SchematicInput } from '${writer}';
const input: SchematicInput = {
  name: 'Cottage v001', dataVersion: 5023,
  regions: [{ name: 'cottage', size: [2, 1, 1], states: [{ name: 'spruce_planks' }], cells: [0, 0] }],
};
writeFileSync('cottage_v001.litematic', writeLitematic(input));
console.log(typeof buildkit);
`,
    );
    const { stdout } = await run(process.execPath, ['build.ts'], { cwd: dir });
    expect(stdout.trim()).toBe('object');
    const build = await readBuild(dir);
    expect(build.versions.map((v) => v.id)).toEqual(['cottage_v001']);
    expect(parseLitematic(await readFile(build.versions[0]!.schematic)).name).toBe('Cottage v001');
  }, 30_000);
});

describe('Palettes, Briefs and Feedback', () => {
  it('writes and reads a Palette', async () => {
    const file = await writePalette(ws, palette);
    expect(file).toBe(path.join(ws, 'palettes', 'tudor-cottage.yaml'));
    expect(await readPalette(ws, 'tudor-cottage')).toEqual(palette);
    await expect(readPalette(ws, 'missing')).rejects.toThrow(/missing\.yaml: the file does not exist/);
  });

  it('writes and reads a Brief, creating the Build folder', async () => {
    const dir = await writeBrief(ws, brief);
    expect(dir).toBe(buildDir(ws, 'cottage'));
    expect((await readdir(dir)).sort()).toEqual(['brief.md', 'refs']);
    expect(await readBrief(dir)).toEqual(brief);
  });

  it('wants the Brief name to match its folder', async () => {
    const dir = path.join(ws, 'builds', 'hut');
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'brief.md'), '---\nname: cottage\npalette: p\nsize: 1x1x1\n---\n');
    await expect(readBrief(dir)).rejects.toThrow(/brief\.md: "name" is cottage, but the Build folder is hut/);
  });

  it('writes Feedback only on a Version that exists', async () => {
    const dir = await writeBrief(ws, brief);
    await expect(writeFeedback(dir, 1, 'more moss')).rejects.toThrow(/no Version cottage_v001/);
    await writeFile(path.join(dir, 'cottage_v001.litematic'), '');
    expect(await readFeedback(dir, 1)).toBeUndefined();
    await writeFeedback(dir, 1, 'more moss\n');
    expect(await readFeedback(dir, 1)).toBe('more moss\n');
    expect(await readFile(path.join(dir, 'cottage_v001.feedback.md'), 'utf8')).toBe('more moss\n');
  });
});

describe('reading', () => {
  it('lists a Build\'s Versions in order with their notes and Feedback', async () => {
    const dir = await writeBrief(ws, brief);
    for (const f of [
      'cottage_v002.litematic', 'cottage_v010.litematic', 'cottage_v001.litematic', 'cottage_v001.notes.md', 'cottage_v001.feedback.md',
      'cottage_v002.notes.md', 'cottage_v012.feedback.md', 'build.ts', 'house_v040.litematic', 'cottage_v3.litematic',
    ]) {
      await writeFile(path.join(dir, f), '');
    }
    await mkdir(path.join(dir, 'scratch'));
    await writeFile(path.join(dir, 'scratch', 'cottage_v099.litematic'), '');
    const build = await readBuild(dir);
    expect(build.name).toBe('cottage');
    expect(build.brief).toEqual(brief);
    expect(build.hasBuildScript).toBe(true);
    expect(build.versions).toEqual([
      { number: 1, id: 'cottage_v001', schematic: path.join(dir, 'cottage_v001.litematic'), notes: path.join(dir, 'cottage_v001.notes.md'), feedback: path.join(dir, 'cottage_v001.feedback.md') },
      { number: 2, id: 'cottage_v002', schematic: path.join(dir, 'cottage_v002.litematic'), notes: path.join(dir, 'cottage_v002.notes.md'), feedback: undefined },
      { number: 10, id: 'cottage_v010', schematic: path.join(dir, 'cottage_v010.litematic'), notes: undefined, feedback: undefined },
    ]);
    // Feedback left on a deleted Version still uses up its number.
    expect(build.nextVersion).toBe(13);
    expect(await nextVersion(dir)).toBe(13);
  });

  it('starts a new Build at Version 1', async () => {
    expect(await nextVersion(await writeBrief(ws, brief))).toBe(1);
  });

  it('reads a whole Workspace and reports what it skipped', async () => {
    await initWorkspace(ws, { checkout: CHECKOUT });
    await writePalette(ws, palette);
    await writePalette(ws, { ...palette, name: 'stone' });
    await writeFile(path.join(ws, 'palettes', 'broken.yaml'), 'name: [\n');
    await writeFile(path.join(ws, 'palettes', 'renamed.yaml'), 'name: other\nversion: "26.3"\nfamilies: []\n');
    await writeFile(path.join(ws, 'palettes', 'notes.txt'), 'ignored');
    await writeBrief(ws, brief);
    await writeBrief(ws, { ...brief, name: 'barn' });
    await mkdir(path.join(ws, 'builds', 'no-brief'));
    await mkdir(path.join(ws, 'builds', 'Bad Name'));

    const workspace = await readWorkspace(ws);
    expect(workspace.palettes.map((p) => p.name)).toEqual(['stone', 'tudor-cottage']);
    expect(workspace.builds.map((b) => [b.name, b.brief?.name])).toEqual([['barn', 'barn'], ['cottage', 'cottage'], ['no-brief', undefined]]);
    expect(workspace.problems.map((p) => [path.relative(ws, p.file), p.message.split(' (')[0]])).toEqual([
      [path.join('palettes', 'broken.yaml'), expect.stringMatching(/^line \d+: invalid YAML/)],
      [path.join('palettes', 'renamed.yaml'), '"name" is other, but the file is named renamed.yaml; they must match'],
      [path.join('builds', 'Bad Name'), 'skipped: not a Build name'],
      [path.join('builds', 'no-brief', 'brief.md'), 'the file does not exist'],
    ]);
  });

  it('reads a Workspace that has no folders yet', async () => {
    expect(await readWorkspace(ws)).toEqual({ dir: ws, palettes: [], builds: [], problems: [] });
  });
});
