import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BuildChangeError, createBuild, pictureProblem, readNotes, readReference, referenceFileName, updateBrief, type BriefDraft } from './builds.ts';
import { initWorkspace, readBrief } from './index.ts';
import { isCompleteGzipNbt, SchematicChecks, schematicFileState } from './schematicFile.ts';
import { buildkitLink, createWorkspaceFolders, linkCommand, probeFolder } from './status.ts';

const CHECKOUT = fileURLToPath(new URL('../../../../', import.meta.url));
/** The smallest NBT a Schematic could be: an empty, unnamed compound. */
const SCHEMATIC = gzipSync(Buffer.from([10, 0, 0, 0]));

let ws: string;
let pics: string;
beforeEach(async () => {
  ws = await mkdtemp(path.join(tmpdir(), 'tuff-kit-ws-'));
  pics = await mkdtemp(path.join(tmpdir(), 'tuff-kit-pics-'));
});
afterEach(async () => {
  await rm(ws, { recursive: true, force: true });
  await rm(pics, { recursive: true, force: true });
});

const draft = (over: Partial<BriefDraft> = {}): BriefDraft => ({
  name: 'cottage',
  palette: 'tudor-cottage',
  size: { width: 7, height: 9, depth: 7 },
  style: 'tudor cottage',
  body: 'A small cottage.\n',
  references: [],
  ...over,
});

describe('probeFolder', () => {
  it('tells a missing folder, a file, an empty folder, another folder and a Workspace apart', async () => {
    expect(await probeFolder(path.join(ws, 'nope'))).toMatchObject({ state: 'missing', message: 'The folder does not exist' });
    await writeFile(path.join(ws, 'file'), 'x');
    expect(await probeFolder(path.join(ws, 'file'))).toMatchObject({ state: 'missing', message: 'This is a file, not a folder' });
    expect(await probeFolder(path.join(pics))).toEqual({ state: 'not-a-workspace', dir: pics, empty: true });
    expect(await probeFolder(ws)).toEqual({ state: 'not-a-workspace', dir: ws, empty: false });
    await mkdir(path.join(ws, 'builds'));
    expect(await probeFolder(ws)).toEqual({ state: 'ready', dir: ws, buildkit: { state: 'missing' } });
  });

  it('counts a package.json that depends on buildkit, and reads the link', async () => {
    await writeFile(path.join(ws, 'package.json'), JSON.stringify({ dependencies: { buildkit: 'link:/x' } }));
    expect(await probeFolder(ws)).toMatchObject({ state: 'ready' });
    await mkdir(path.join(ws, 'node_modules'));
    await symlink(path.join(ws, 'gone'), path.join(ws, 'node_modules', 'buildkit'), 'junction');
    expect(await buildkitLink(ws)).toEqual({ state: 'broken', target: path.join(ws, 'gone') });
  });

  it('sees the link initWorkspace makes', async () => {
    await initWorkspace(ws, { checkout: CHECKOUT });
    expect(await probeFolder(ws)).toEqual({ state: 'ready', dir: ws, buildkit: { state: 'linked', target: path.join(CHECKOUT, 'buildkit') } });
  });

  it('sets up the folders alone, without a checkout', async () => {
    await createWorkspaceFolders(path.join(ws, 'new', 'ws'));
    expect((await readdir(path.join(ws, 'new', 'ws'))).sort()).toEqual(['builds', 'palettes']);
  });

  it('gives the command that links buildkit', () => {
    expect(linkCommand('/home/me/ws')).toBe('node buildkit/bin/tuff-kit.ts init /home/me/ws');
    expect(linkCommand('/home/me/my ws')).toBe('node buildkit/bin/tuff-kit.ts init "/home/me/my ws"');
  });
});

describe('Schematic completeness', () => {
  it('takes a whole gzip member around an NBT compound, and nothing less', async () => {
    expect(await isCompleteGzipNbt(SCHEMATIC)).toBe(true);
    for (let cut = 0; cut < SCHEMATIC.length; cut++) expect(await isCompleteGzipNbt(SCHEMATIC.subarray(0, cut))).toBe(false);
    expect(await isCompleteGzipNbt(gzipSync(Buffer.from('not nbt')))).toBe(false);
    expect(await isCompleteGzipNbt(Buffer.from([10, 0, 0, 0]))).toBe(false);
  });

  it('checks a file once per size and time', async () => {
    const file = path.join(ws, 'a_v001.litematic');
    expect(await schematicFileState(file)).toBe('missing');
    await writeFile(file, SCHEMATIC.subarray(0, 10));
    const checks = new SchematicChecks();
    expect(await checks.state(file)).toBe('incomplete');
    await writeFile(file, SCHEMATIC);
    expect(await checks.state(file)).toBe('complete');
    await rm(file);
    expect(await checks.state(file)).toBe('missing');
  });
});

describe('reference pictures', () => {
  it('names a copied picture safely and uniquely', () => {
    expect(referenceFileName('front.png', new Set())).toBe('front.png');
    expect(referenceFileName('Front View (1).PNG', new Set())).toBe('Front-View-1.png');
    expect(referenceFileName('C:\\Users\\me\\café.jpg', new Set())).toBe('cafe.jpg');
    expect(referenceFileName('front.png', new Set(['front.png', 'front-2.png']))).toBe('front-3.png');
    expect(referenceFileName('FRONT.png', new Set(['front.png']))).toBe('FRONT-2.png');
    expect(referenceFileName('...png', new Set())).toBe('picture.png');
    expect(pictureProblem('/a/b.webp')).toBeUndefined();
    expect(pictureProblem('/a/b.txt')).toMatch(/not a picture/);
  });
});

describe('createBuild and updateBrief', () => {
  it('makes the Build folder with brief.md and the pictures in refs/', async () => {
    await writeFile(path.join(pics, 'Front View.png'), 'png bytes');
    await writeFile(path.join(pics, 'side.jpg'), 'jpg bytes');
    const made = await createBuild(ws, draft({ addPictures: [path.join(pics, 'Front View.png'), path.join(pics, 'side.jpg')] }));
    expect(made.dir).toBe(path.join(ws, 'builds', 'cottage'));
    expect(made.brief.references).toEqual(['refs/Front-View.png', 'refs/side.jpg']);
    expect(await readBrief(made.dir)).toEqual(made.brief);
    expect(await readFile(path.join(made.dir, 'refs', 'Front-View.png'), 'utf8')).toBe('png bytes');
    expect(await readReference(made.dir, 'refs/side.jpg')).toEqual({ bytes: new Uint8Array(Buffer.from('jpg bytes')), type: 'image/jpeg' });
  });

  it('refuses a taken name, a bad name, a bad Brief and a missing picture, writing nothing', async () => {
    await createBuild(ws, draft());
    await expect(createBuild(ws, draft())).rejects.toMatchObject({ reason: 'exists' });
    await expect(createBuild(ws, draft({ name: 'Big House' }))).rejects.toMatchObject({ reason: 'invalid' });
    await expect(createBuild(ws, draft({ name: 'hut', size: { width: 0, height: 1, depth: 1 } }))).rejects.toMatchObject({ reason: 'invalid', message: expect.stringMatching(/"size"/) });
    await expect(createBuild(ws, draft({ name: 'hut', addPictures: [path.join(pics, 'gone.png')] }))).rejects.toBeInstanceOf(BuildChangeError);
    await expect(createBuild(ws, draft({ name: 'hut', addPictures: ['relative.png'] }))).rejects.toMatchObject({ reason: 'invalid' });
    expect(await readdir(path.join(ws, 'builds'))).toEqual(['cottage']);
  });

  it('rewrites the Brief, keeps chosen references, adds new pictures and leaves dropped files', async () => {
    await writeFile(path.join(pics, 'a.png'), 'a');
    await writeFile(path.join(pics, 'b.png'), 'b');
    const made = await createBuild(ws, draft({ addPictures: [path.join(pics, 'a.png')] }));
    const again = await updateBrief(ws, draft({ style: 'bigger', references: [], addPictures: [path.join(pics, 'b.png'), path.join(pics, 'a.png')] }));
    // a.png is the same bytes as refs/a.png, so it is reused rather than copied as a-2.png.
    expect(again.brief).toMatchObject({ style: 'bigger', references: ['refs/b.png', 'refs/a.png'] });
    expect((await readdir(path.join(made.dir, 'refs'))).sort()).toEqual(['a.png', 'b.png']);
    await expect(updateBrief(ws, draft({ name: 'nothing' }))).rejects.toMatchObject({ reason: 'missing' });
  });

  it('reads notes when there are some', async () => {
    const { dir } = await createBuild(ws, draft());
    expect(await readNotes(dir, 1)).toBeUndefined();
    await writeFile(path.join(dir, 'cottage_v001.notes.md'), '## What I built\n');
    expect(await readNotes(dir, 1)).toBe('## What I built\n');
  });

  it('refuses reference paths outside refs/', async () => {
    const { dir } = await createBuild(ws, draft());
    await expect(readReference(dir, 'brief.md')).rejects.toThrow(/not a file under refs/);
    await expect(readReference(dir, 'refs/../brief.md')).rejects.toThrow(/"\.\." part/);
  });
});
