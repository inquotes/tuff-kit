import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { readProfile, SERVER_SHA256, summarize } from '../../../buildkit/src/simulation.ts';
import { buildVolume, parseLitematic, writeLitematic } from '../core/schematic/index.ts';
import { hash, writeJson } from './publication/files.ts';
import { starterWithValidation } from './publication/prepare.ts';
import { type ReleaseSource } from './publication/source.ts';
import { readValidation, retestVersion } from './validation.ts';

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

const name = 'collector_v001.litematic';
const bytes = writeLitematic({
  name: 'Collector v001', dataVersion: 5023,
  regions: [{ name: 'collector', size: [1, 1, 1], states: [{ name: 'hopper' }], cells: [0] }],
});
const sha256 = hash(bytes);
const brief = '---\nname: collector\nbuildType: technical\n---\nCollect eggs.';
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'tuff-validation-'));
  roots.push(root);
  const dir = join(root, 'collector');
  await mkdir(dir);
  await writeFile(join(dir, name), bytes);
  await writeFile(join(dir, 'brief.md'), brief);
  return dir;
}

async function trial(dir: string, options: { outside?: boolean; goal?: number; watch?: boolean; index?: number } = {}) {
  const index = options.index ?? 1;
  const path = join(dir, 'scratch', 'simulations', 'collector_v001-' + index);
  await mkdir(path, { recursive: true });
  const watch = options.watch ?? true;
  const profile = readProfile({
    containers: [[0, 0, 0]], items: ['minecraft:egg'], measureTicks: 100, warmupTicks: 0,
    minimumPerHour: { 'minecraft:egg': options.goal ?? 1 },
    ...(watch && { watch: 'minecraft:chicken', min: [0, 0, 0], max: [0, 1, 0] }),
  });
  const stream = [
    { tick: 0, clock: 210, ages: [], counts: [0], seen: 0 },
    ...(watch ? [{ tick: 50, uuid: 'first', pos: [options.outside ? 1 : 0, 1, 0] }] : []),
    { tick: 100, clock: 310, ages: [], counts: [1], seen: Number(watch) },
  ].map(row => JSON.stringify(row)).join('\n');
  await writeJson(join(path, 'conditions.json'), {
    schematic: name, sha256, profile, started: new Date(index * 1000).toISOString(),
    minecraft: '26.3', serverSha256: SERVER_SHA256, world: 'Flat', limitations: ['No players'],
  });
  await writeFile(join(path, 'observations.jsonl'), stream);
  await writeJson(join(path, 'summary.json'), summarize(stream, profile, 0).summary);
  return path;
}

it('separates matching hard checks from gameplay and rejects stale or inconsistent evidence', async () => {
  const dir = await fixture();
  const header = '- Palette: none\n- Hard checks:\n  - size: ok: within limits\n  - floating: ok: supported\n';
  await writeFile(join(dir, 'collector_v001.notes.md'), header + `- Schematic: ${name} (sha256 ${sha256.slice(0, 16)})\n`);
  expect(await readValidation(dir, 1)).toMatchObject({ status: 'untested', structural: { status: 'passed' } });
  const path = await trial(dir);
  expect(await readValidation(dir, 1)).toMatchObject({
    status: 'passed', evidence: { path, total: 1, outside: 0, rates: [{ item: 'minecraft:egg', delta: 1, perHour: 720 }] },
  });
  await writeJson(join(path, 'summary.json'), { measurement: { end: 100 } });
  expect((await readValidation(dir, 1)).status).toBe('untested');
  await trial(dir, { index: 2 });
  await writeFile(join(dir, name), Buffer.concat([bytes, Buffer.from([0])]));
  const changed = await readValidation(dir, 1);
  expect(changed.status).toBe('untested');
  expect(changed.structural).toBeUndefined();
  expect(changed.evidence).toBeUndefined();
});

it('checks targets, outside sightings and requested coverage on the latest trial', async () => {
  const dir = await fixture();
  await trial(dir, { goal: 800, outside: true });
  const failed = await readValidation(dir, 1);
  expect(failed.status).toBe('failed');
  expect(failed.reasons.join(' ')).toMatch(/800.*outside/);
  await trial(dir, { index: 2, watch: false });
  expect((await readValidation(dir, 1)).status).toBe('partial');
  await trial(dir, { index: 3 });
  expect((await readValidation(dir, 1)).status).toBe('passed');
  const bad = await trial(dir, { index: 4 });
  await rm(join(bad, 'observations.jsonl'));
  const fallback = await readValidation(dir, 1);
  expect(fallback.status).toBe('partial');
  expect(fallback.evidence?.path).toContain('collector_v001-3');
});

it('asks for a missing profile and can reuse the saved profile without running a Build script', async () => {
  const dir = await fixture();
  const jar = join(dir, 'missing.jar');
  await expect(retestVersion(dir, 1, { jar })).rejects.toMatchObject({ code: 'NEED_PROFILE' });
  await trial(dir);
  await expect(retestVersion(dir, 1, { jar })).rejects.toMatchObject({ code: 'NEED_JAR' });
  expect(await readFile(join(dir, name))).toEqual(Buffer.from(bytes));
});

it('flags a later Brief with a different goal or test environment without changing the original measurements', async () => {
  const dir = await fixture();
  await trial(dir);
  await writeFile(join(dir, 'brief.md'), brief.replace('buildType: technical', [
    'buildType: technical', 'validation:', '  enabled: true', '  production: true', '  containment: true',
    '  target: 900 eggs per hour', '  conditions: On uneven terrain',
  ].join('\n')));
  const result = await readValidation(dir, 1);
  expect(result.status).toBe('partial');
  expect(result.reasons.join(' ')).toMatch(/target.*conditions/);
  expect(result.evidence?.rates[0]?.perHour).toBe(720);
});

it('seeds new Release copy with partial, private, Version-specific evidence and preserves both archetypes', async () => {
  const dir = await fixture();
  const source = {
    dir, file: join(dir, name), sha256, volume: buildVolume(parseLitematic(bytes)),
    draft: { number: 1, schematic: { width: 1, height: 1, depth: 1, blocks: 1 } },
  } as ReleaseSource;
  const pending = await starterWithValidation(source);
  expect(pending.page.archetypes).toEqual(['technical']);
  expect(pending.page.usage?.verification?.inGame).toBe('pending');
  await writeFile(join(dir, 'brief.md'), brief.replace('technical', 'both\npalette: builtin:mosswood'));
  await trial(dir);
  const draft = await starterWithValidation(source);
  expect(draft.page.archetypes).toEqual(['architectural', 'technical']);
  expect(draft.page.usage?.verification?.inGame).toBe('partial');
  expect(draft.page.usage?.verification?.summary).toContain('720 per hour');
  expect(JSON.stringify(draft.page)).not.toContain('scratch');
  expect(draft.evidence.claims.find(c => c.kind === 'gameplay')?.file).toBe('scratch/simulations/collector_v001-1/summary.json');
  const stale = await starterWithValidation({ ...source, sha256: 'other' });
  expect(stale.page.usage?.verification?.inGame).toBe('pending');
});
