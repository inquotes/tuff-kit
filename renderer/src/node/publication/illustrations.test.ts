import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decode, encode } from 'fast-png';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { buildVolume, parseLitematic } from '../../core/schematic/index.ts';
import { litematic } from '../../core/schematic/test-litematic.ts';
import { hash, writeJson } from './files.ts';
import { readIllustrations, renderIllustrations } from './illustrations.ts';

const volume = buildVolume(parseLitematic(litematic([{
  name: 'porch', position: [0, 0, 0], size: [1, 1, 1], cells: [0], table: [{ name: 'minecraft:stone' }],
}])));
const source = { dir: '', version: 'v001', sha256: 'a'.repeat(64), volume, draft: { clientHash: 'b'.repeat(64) } };
const porch = { subject: 'Porch', alt: 'Stone step', selection: { layers: [0, 0] }, view: 'top-ortho', size: [3, 1], crop: 'tight' };
const save = (changes = {}) => writeJson(join(source.dir, 'release', 'illustrations', 'plans.json'), {
  version: source.version, sha256: source.sha256, illustrations: { porch: { ...porch, ...changes } },
});
const render = async () => encode({ width: 3, height: 1, channels: 4, data: Uint8Array.of(0,0,0,0, 3,2,1,255, 0,0,0,0) });

beforeEach(async () => {
  source.dir = await mkdtemp(join(tmpdir(), 'illustrations-'));
  await save();
});
afterEach(() => rm(source.dir, { recursive: true, force: true }));

it('reopens one cropped file by stable ID and regenerates without moving its target', async () => {
  await renderIllustrations(source, render);
  const review = await readIllustrations(source);
  expect(review.errors).toEqual([]);
  const bytes = await readFile(review.files['illustration-porch.png']!);
  expect(decode(bytes)).toMatchObject({ width: 1, height: 1, data: Uint8Array.of(3,2,1,255) });
  expect(review.assets).toEqual({ porch: {
    kind: 'illustration', alt: 'Stone step', file: 'illustration-porch.png', bytes: bytes.length, sha256: hash(bytes),
  } });
  await renderIllustrations(source, render, 'porch');
  expect(await readIllustrations(source)).toEqual(review);
});

it('rejects stale framing, swapped bytes and source changes, but keeps an alt correction', async () => {
  await renderIllustrations(source, render);
  await save({ alt: 'Entrance step' });
  expect((await readIllustrations(source)).assets['porch']?.alt).toBe('Entrance step');
  await save({ crop: [0, 0, 2, 1] });
  const stale = await readIllustrations(source);
  expect(stale.errors.join()).toMatch(/porch.*regenerate/i);
  expect(stale.assets).toEqual({});
  await renderIllustrations(source, render);
  const review = await readIllustrations(source);
  expect(review.warnings.join()).toMatch(/porch.*markers.*captions/);
  const path = review.files['illustration-porch.png']!;
  expect(decode(await readFile(path)).width).toBe(2);
  expect((await readIllustrations({ ...source, version: 'v002' })).errors.join()).toMatch(/v002/);
  expect((await readIllustrations({ ...source, draft: { clientHash: 'c'.repeat(64) } })).assets).toEqual({});
  await writeFile(path, await render());
  expect((await readIllustrations(source)).errors.join()).toMatch(/porch.*changed/);
});

it('reports an empty final crop and an unknown View without reusing the old image', async () => {
  await renderIllustrations(source, render);
  await save({ crop: [0, 0, 1, 1] });
  await expect(renderIllustrations(source, render)).rejects.toThrow(/empty/i);
  expect((await readIllustrations(source)).assets).toEqual({});
  await save({ view: 'removed' });
  await expect(renderIllustrations(source, render)).rejects.toThrow(/View/);
});

it('rejects obsolete mask controls instead of rendering the whole Schematic', async () => {
  await save({ selection: { floor: [0, 0] } });
  await expect(renderIllustrations(source, render)).rejects.toThrow(/floor/);
  await save({ selection: { keep: null } });
  await expect(renderIllustrations(source, render)).rejects.toThrow(/keep/);
});
