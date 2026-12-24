import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BUILT_IN_PALETTES } from '../core/workspace/builtInPalettes.ts';
import { linkCommand } from '../node/workspace/status.ts';
import type { BriefInput, WorkspaceChange } from '../preload/api.ts';
import { draftOf, loadSetting, WorkspaceService } from './workspaceService.ts';

const CHECKOUT = fileURLToPath(new URL('../../../', import.meta.url));
const SCHEMATIC = gzipSync(Buffer.from([10, 0, 0, 0]));

let root: string;
let ws: string;
let settingFile: string;
let changes: WorkspaceChange[];
let service: WorkspaceService;

const brief = (over: Partial<BriefInput> = {}): BriefInput => ({
  name: 'cottage',
  palette: 'tudor-cottage',
  size: { width: 7, height: 9, depth: 7 },
  style: 'tudor cottage',
  body: 'A small cottage.\n',
  references: [],
  ...over,
});

function makeService(checkout: string | undefined = undefined): WorkspaceService {
  return new WorkspaceService({
    settingFile,
    checkout,
    targetVersion: '26.3',
    onChange: (c) => changes.push(c),
    watch: { settleMs: 30, pollMs: 200 },
  });
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'tuff-kit-svc-'));
  ws = path.join(root, 'ws');
  settingFile = path.join(root, 'profile', 'workspace.json');
  changes = [];
  service = makeService();
  await service.start();
});
afterEach(async () => {
  service.close();
  await rm(root, { recursive: true, force: true });
});

describe('the Workspace setting', () => {
  it('starts unset, remembers the folder between launches and reports its state', async () => {
    expect(await service.status()).toEqual({ state: 'unset' });
    expect(await service.read()).toEqual({ ok: false, status: { state: 'unset' } });
    expect(await service.setDir(ws)).toMatchObject({ state: 'missing', dir: ws });
    expect(await loadSetting(settingFile)).toBe(ws);
    await mkdir(ws);
    expect(await service.status()).toEqual({ state: 'not-a-workspace', dir: ws, empty: true, canLinkBuildkit: false });

    service.close();
    service = makeService();
    await service.start();
    expect(service.current).toBe(ws);
    await expect(service.setDir('relative/path')).rejects.toThrow(/absolute path/);
  });

  it('sets up folders only when packaged, and the full Workspace from a checkout', async () => {
    // Exercise a path that needs quoting, like the Windows CI runner's temporary folder.
    ws = path.join(root, 'RUNNER~1', 'ws');
    await service.setDir(ws);
    expect(await service.setUp()).toEqual({
      ok: true,
      status: { state: 'ready', dir: ws, canLinkBuildkit: false, buildkit: { state: 'missing', fix: linkCommand(ws) } },
    });
    expect((await readdir(ws)).sort()).toEqual(['builds', 'palettes']);

    service.close();
    service = makeService(CHECKOUT);
    await service.start();
    const done = await service.setUp();
    expect(done).toMatchObject({ ok: true, status: { state: 'ready', canLinkBuildkit: true, buildkit: { state: 'linked', target: path.join(CHECKOUT, 'buildkit') } } });
    expect((await readdir(ws)).sort()).toEqual(['builds', 'node_modules', 'package.json', 'palettes']);
  });

  it('tells the window when the folder changes', async () => {
    await mkdir(path.join(ws, 'builds'), { recursive: true });
    await service.setDir(ws);
    expect(changes.at(-1)).toEqual({ dir: ws, events: [{ type: 'status', status: expect.objectContaining({ state: 'ready' }) }] });
  });
});

describe('reading and writing', () => {
  beforeEach(async () => {
    await service.setDir(ws);
    await service.setUp();
  });

  it('uses built-ins across Workspaces without creating files or taking local names', async () => {
    expect(new Set(BUILT_IN_PALETTES.map((p) => p.name)).size).toBeGreaterThanOrEqual(5);
    const [first, second] = BUILT_IN_PALETTES;
    expect(await service.createBuild(brief({ palette: first.name }))).toMatchObject({ ok: true });
    expect(await service.updateBrief(brief({ palette: second.name }))).toMatchObject({ ok: true });
    expect(await service.read()).toMatchObject({ workspace: { palettes: [], builds: [{ brief: { palette: second.name } }] } });
    expect(await service.savePalette(first, true)).toMatchObject({ ok: false, reason: 'invalid' });
    expect(await readdir(path.join(ws, 'palettes'))).toEqual([]);

    await service.setDir(path.join(root, 'other'));
    await service.setUp();
    expect(await service.savePalette({ name: 'mosswood', families: ['stone'], strict: true }, false)).toMatchObject({ ok: true });
    expect(await service.readPalette('mosswood')).toMatchObject({ ok: true, palette: { families: ['stone'] } });
    for (const preset of BUILT_IN_PALETTES) {
      expect(await service.readPalette(preset.name)).toEqual({ ok: true, palette: preset });
    }
    expect(await service.createBuild(brief({ palette: 'builtin:missing' }))).toMatchObject({ ok: false, reason: 'invalid' });
  });

  it('writes, reads and edits a technical Brief without a Palette, checking any named Palette', async () => {
    const validation = { enabled: true, production: false, containment: true, conditions: 'No players' };
    const input = brief({ buildType: 'technical', palette: '', style: '', validation });
    expect(await service.createBuild(input)).toMatchObject({ ok: true, brief: input });
    const file = path.join(ws, 'builds', input.name, 'brief.md');
    const original = await readFile(file, 'utf8');
    expect(original).not.toContain('palette:');
    expect(await service.read()).toMatchObject({ workspace: { builds: [{ brief: input }], problems: [] } });
    expect(await service.updateBrief({ ...input, palette: 'gone' })).toMatchObject({ ok: false, reason: 'invalid' });
    expect(await service.updateBrief({ ...input, buildType: 'both' })).toMatchObject({ ok: false, reason: 'invalid' });
    expect(await readFile(file, 'utf8')).toBe(original);
    const edited = brief({ buildType: 'both', palette: BUILT_IN_PALETTES[0].name, validation: { ...validation, enabled: false, target: '10/h' } });
    expect(await service.updateBrief(edited)).toMatchObject({ ok: true, brief: edited });
    expect(await service.read()).toMatchObject({ workspace: { builds: [{ brief: edited }] } });
  });

  it('saves Palettes under the name rules, refusing to overwrite unless asked', async () => {
    const saved = await service.savePalette({ name: 'tudor-cottage', families: ['spruce', 'cobblestone'], strict: false }, false);
    expect(saved).toEqual({
      ok: true,
      file: path.join(ws, 'palettes', 'tudor-cottage.yaml'),
      palette: { name: 'tudor-cottage', version: '26.3', families: ['spruce', 'cobblestone'], strict: false },
    });
    expect(await readFile(path.join(ws, 'palettes', 'tudor-cottage.yaml'), 'utf8')).toBe('name: tudor-cottage\nversion: "26.3"\nfamilies: [spruce, cobblestone]\nstrict: false\n');
    expect(await service.savePalette({ name: 'tudor-cottage', families: [], strict: true }, false)).toMatchObject({ ok: false, reason: 'exists' });
    expect(await service.savePalette({ name: 'tudor-cottage', families: ['tuff'], strict: true }, true)).toMatchObject({ ok: true });
    expect(await service.savePalette({ name: 'Tudor Cottage', families: [], strict: true }, false)).toMatchObject({ ok: false, reason: 'invalid', message: expect.stringMatching(/lowercase/) });
    expect(await service.savePalette({ name: 'x', families: ['spruce', 'spruce'], strict: true }, false)).toMatchObject({ ok: false, reason: 'invalid' });
    expect(await service.readPalette('tudor-cottage')).toEqual({ ok: true, palette: { name: 'tudor-cottage', version: '26.3', families: ['tuff'], strict: true } });
    expect(await service.readPalette('nope')).toMatchObject({ ok: false });
  });

  it('creates a Build, lists its Versions in order and hides one still being written', async () => {
    expect(await service.createBuild(brief())).toMatchObject({ ok: false, reason: 'invalid', message: 'There is no saved Palette named tudor-cottage' });
    await service.savePalette({ name: 'tudor-cottage', families: ['spruce'], strict: false }, false);
    const pic = path.join(root, 'front.png');
    await writeFile(pic, 'png');
    const made = await service.createBuild(brief({ addPictures: [pic] }));
    expect(made).toMatchObject({ ok: true, build: 'cottage', dir: path.join(ws, 'builds', 'cottage'), brief: { references: ['refs/front.png'] } });
    expect(await service.createBuild(brief())).toMatchObject({ ok: false, reason: 'exists' });
    expect(await service.readReference('cottage', 'refs/front.png')).toMatchObject({ ok: true, type: 'image/png' });

    const dir = path.join(ws, 'builds', 'cottage');
    await writeFile(path.join(dir, 'cottage_v002.litematic'), SCHEMATIC);
    await writeFile(path.join(dir, 'cottage_v001.litematic'), SCHEMATIC);
    await writeFile(path.join(dir, 'cottage_v001.notes.md'), 'notes');
    await writeFile(path.join(dir, 'cottage_v003.litematic'), SCHEMATIC.subarray(0, 9));
    const read = await service.read();
    if (!read.ok) throw new Error('not read');
    const build = read.workspace.builds[0]!;
    expect(build.versions.map((v) => [v.id, v.hasNotes, v.hasFeedback])).toEqual([['cottage_v001', true, false], ['cottage_v002', false, false]]);
    expect(build).toMatchObject({ writing: [3], nextVersion: 4, defaultPromptKind: 'revise', briefProblem: undefined, created: expect.any(Number) });
    expect(read.workspace.palettes.map((p) => p.name)).toEqual(['tudor-cottage']);
    expect(await service.versionFile('cottage', 3)).toEqual({ ok: false, message: 'cottage_v003.litematic is still being written (or is damaged)' });
    expect(await service.versionFile('cottage', 2)).toEqual({ ok: true, file: path.join(dir, 'cottage_v002.litematic') });
    expect(await service.versionFile('cottage', 9)).toMatchObject({ ok: false });
    expect(service.versionOfPath(path.join(dir, 'cottage_v002.litematic'))).toEqual({ build: 'cottage', number: 2 });
    expect(service.versionOfPath(path.join(dir, 'scratch', 'cottage.litematic'))).toBeUndefined();
    expect(service.versionOfPath(path.join(root, 'cottage_v002.litematic'))).toBeUndefined();
  });

  it('creates, limits and clears an automatically sized Build on disk', async () => {
    await service.savePalette({ name: 'tudor-cottage', families: ['spruce'], strict: false }, false);
    const { size, ...auto } = brief();
    const file = path.join(ws, 'builds', 'cottage', 'brief.md');
    expect(await service.createBuild(auto)).toMatchObject({ ok: true, brief: auto });
    expect(await readFile(file, 'utf8')).not.toContain('size:');
    const footprint = { width: 19, depth: 20 };
    expect(await service.updateBrief({ ...auto, size: footprint })).toMatchObject({ ok: true });
    const read = await service.read();
    if (!read.ok) throw new Error('not read');
    expect(read.workspace.builds[0]!.brief?.size).toStrictEqual(footprint);
    expect(await service.updateBrief({ ...auto, size })).toMatchObject({ ok: true, brief: { size } });
    expect(await service.updateBrief(auto)).toMatchObject({ ok: true });
    expect(await readFile(file, 'utf8')).not.toContain('size:');
  });

  it('shows a malformed Brief as a problem on its Build', async () => {
    await mkdir(path.join(ws, 'builds', 'hut'), { recursive: true });
    await writeFile(path.join(ws, 'builds', 'hut', 'brief.md'), '---\nname: hut\nsize: [9\n---\n');
    await writeFile(path.join(ws, 'palettes', 'broken.yaml'), 'name: other\n');
    const read = await service.read();
    if (!read.ok) throw new Error('not read');
    expect(read.workspace.builds).toEqual([expect.objectContaining({ name: 'hut', brief: undefined, briefProblem: expect.stringMatching(/invalid YAML/), defaultPromptKind: 'start' })]);
    expect(read.workspace.problems).toEqual([
      { file: path.join(ws, 'palettes', 'broken.yaml'), message: expect.any(String) },
      { file: path.join(ws, 'builds', 'hut', 'brief.md'), message: expect.stringMatching(/invalid YAML/), build: 'hut' },
    ]);
  });

  it('updates a Brief, and reads and writes Feedback and notes', async () => {
    await service.savePalette({ name: 'p', families: [], strict: false }, false);
    await service.createBuild(brief({ palette: 'p' }));
    expect(await service.updateBrief(brief({ palette: 'p', style: 'bigger' }))).toMatchObject({ ok: true, brief: { style: 'bigger' } });
    expect(await service.updateBrief(brief({ name: 'hut', palette: 'p' }))).toMatchObject({ ok: false, reason: 'missing' });
    expect(await service.writeFeedback('cottage', 1, 'roof')).toMatchObject({ ok: false, message: expect.stringMatching(/no Version cottage_v001/) });
    const dir = path.join(ws, 'builds', 'cottage');
    await writeFile(path.join(dir, 'cottage_v001.litematic'), SCHEMATIC);
    expect(await service.readFeedback('cottage', 1)).toEqual({ ok: true, text: undefined });
    expect(await service.writeFeedback('cottage', 1, 'roof too flat\n')).toEqual({ ok: true, file: path.join(dir, 'cottage_v001.feedback.md') });
    expect(await service.readFeedback('cottage', 1)).toEqual({ ok: true, text: 'roof too flat\n' });
    expect(await service.readNotes('cottage', 1)).toEqual({ ok: true, text: undefined });
    expect(await service.readNotes('../x', 1)).toMatchObject({ ok: false });
    expect(await service.readFeedback('cottage', 0)).toMatchObject({ ok: false });
  });

  it('gives the prompt line for each kind', async () => {
    await service.savePalette({ name: 'p', families: [], strict: false }, false);
    await service.createBuild(brief({ palette: 'p' }));
    const dir = path.join(ws, 'builds', 'cottage');
    const line = (k: string) => `Use the build skill ${k} the Build in \`${dir}${path.sep}\`.`;
    expect(await service.prompt('cottage', 'revise')).toEqual({ ok: true, kind: 'start', line: line('to start') });
    await writeFile(path.join(dir, 'cottage_v001.litematic'), SCHEMATIC);
    expect(await service.prompt('cottage', undefined)).toEqual({ ok: true, kind: 'revise', line: line('to revise') });
    expect(await service.prompt('cottage', 'fresh')).toEqual({ ok: true, kind: 'fresh', line: line('for a fresh take on') });
    expect(await service.prompt('cottage', 'sideways')).toMatchObject({ ok: false });
    expect(await service.prompt('nope', undefined)).toMatchObject({ ok: false, message: 'There is no Build named nope' });
  });
});

describe('draftOf', () => {
  it('turns away what is not a Brief form', () => {
    expect(draftOf(null)).toMatch(/not a Brief/);
    expect(draftOf({ ...brief(), references: 'refs/a.png' })).toMatch(/references/);
    expect(draftOf({ ...brief(), addPictures: [1] })).toMatch(/addPictures/);
    expect(draftOf({ ...brief(), buildType: 'other' })).toMatch(/buildType/);
    expect(draftOf({ ...brief(), validation: { enabled: 1, production: false, containment: true } })).toMatch(/validation/);
    expect(draftOf({ ...brief(), buildType: 'both', validation: { enabled: true, production: false, containment: false } })).toMatch(/at least one measurement/);
    expect(draftOf({ ...brief(), buildType: 'technical', palette: '../gone' })).toMatch(/palette/);
    expect(draftOf(brief())).toMatchObject({ name: 'cottage', addPictures: [] });
  });
});
