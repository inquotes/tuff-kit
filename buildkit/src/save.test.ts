import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseLitematic } from '../../renderer/src/core/schematic/index.ts';
import { describePalette } from './commands/catalog.ts';
import { notesText } from './commands/makeVersion.ts';
import { formatSummary, MAKE_VERSION_ENV, type SavedReport } from './save.ts';
import { testBuild, testCatalog, testPalette } from './testing.ts';

const dirs: string[] = [];
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'buildkit-save-'));
  dirs.push(dir);
  return dir;
};

afterEach(() => {
  delete process.env[MAKE_VERSION_ENV];
  process.exitCode = 0;
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('save', () => {
  it('keeps size and floating checks active without a Palette', () => {
    const b = testBuild({ brief: { buildType: 'technical', palette: '', size: { height: 2 } } });
    b.setBlock([0, 0, 0], 'cobblestone');
    b.setBlock([0, 2, 0], 'glass');
    const { report } = b.schematic();
    expect(report.ok).toBe(false);
    const text = formatSummary('collector.litematic', report);
    expect(text).not.toMatch(/palette/i);
    expect(text).toMatch(/FAIL {2}size/);
    expect(text).toMatch(/FAIL {2}floating/);
    expect(() => testBuild({ brief: { palette: '' } })).toThrow(/Palette/);
  });

  it('keeps strict Palettes and combines mechanism and architectural notes for Both', () => {
    const b = testBuild({ brief: { buildType: 'both' }, palette: { strict: true, families: ['spruce'] } });
    b.setBlock([0, 0, 0], 'glass');
    const { report } = b.schematic();
    expect(report.checks.find(c => c.name === 'palette')?.ok).toBe(false);
    const facts = {
      build: report.build, number: 1, report: { ...report, saves: 1 }, git: { commit: 'abc', dirty: false },
      now: new Date(), schematicBytes: new Uint8Array(), script: new Uint8Array(),
    };
    const notes = notesText({ ...facts, brief: b.brief });
    expect(notes).toContain('mechanism');
    expect(notes).toContain('role plan');
    expect(notes).toContain('## Functional validation');
    const validation = { enabled: false, production: true, containment: true };
    expect(notesText({ ...facts, brief: { ...b.brief, validation } })).not.toContain('## Functional validation');
  });

  it('reports the measured size without imposing a default footprint', async () => {
    const b = testBuild({ dir: tempDir(), brief: { size: undefined } });
    b.fill([0, 0, 0], [22, 0, 25], 'cobblestone');
    const { report, file, bytes } = await b.save({ quiet: true });
    expect(report.ok).toBe(true);
    expect(report.size).toEqual({ width: 23, height: 1, depth: 26 });
    expect(formatSummary(file, report)).toContain('23 x 1 x 26 (W x H x D, x y z); no size limits in the Brief');
    const notes = notesText({
      build: report.build, number: 1, report: { ...report, saves: 1 }, git: { commit: 'abc', dirty: false },
      now: new Date(), schematicBytes: bytes, script: new Uint8Array(),
    });
    expect(notes).toContain('23 x 1 x 26 (W x H x D); no size limits in the Brief');
  });

  it("writes work in progress into the Build's scratch folder", async () => {
    const dir = tempDir();
    const b = testBuild({ dir });
    b.fill([0, 0, 0], [2, 1, 2], 'cobblestone');
    const result = await b.save({ quiet: true });
    expect(result.file).toBe(join(dir, 'scratch', 'cottage.litematic'));
    const read = parseLitematic(readFileSync(result.file));
    expect(read.name).toBe('Cottage (scratch)');
    expect(read.regions[0]!.size).toEqual([3, 2, 3]);
    expect(process.exitCode ?? 0).toBe(0);
  });

  it('still writes, but exits non-zero, when a hard check fails', async () => {
    const dir = tempDir();
    const b = testBuild({ dir, brief: { size: { width: 2, height: 2, depth: 2 } } });
    b.fill([0, 0, 0], [2, 0, 0], 'cobblestone');
    const result = await b.save({ quiet: true });
    expect(existsSync(result.file)).toBe(true);
    expect(result.report.ok).toBe(false);
    expect(process.exitCode).toBe(1);
  });

  it('writes where make-version says, with the Version name and time, and a report', async () => {
    const dir = tempDir();
    process.env[MAKE_VERSION_ENV] = JSON.stringify({ schematic: join(dir, 'out.litematic'), report: join(dir, 'out.json'), name: 'Cottage v003', time: 1_765_000_000_000 });
    const b = testBuild({ dir });
    b.setBlock([0, 0, 0], 'cobblestone');
    await b.save({ quiet: true });
    expect(existsSync(join(dir, 'scratch'))).toBe(false);
    expect(parseLitematic(readFileSync(join(dir, 'out.litematic'))).name).toBe('Cottage v003');
    const report = JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8')) as SavedReport;
    expect(report).toMatchObject({ build: 'cottage', ok: true, blockCount: 1, byFamily: [['cobblestone', 1]] });
    expect(report.saves).toBeGreaterThanOrEqual(1);
  });

  it('prints a summary an agent can act on', () => {
    const b = testBuild({ palette: { families: ['cobblestone'] } });
    b.fill([0, 0, 0], [1, 0, 0], 'cobblestone');
    b.setBlock([0, 3, 0], 'glass');
    const text = formatSummary('/w/builds/cottage/scratch/cottage.litematic', b.schematic().report, { cwd: '/w/builds/cottage', renderHint: true });
    expect(text).toContain(`Saved ${join('scratch', 'cottage.litematic')}`);
    expect(text).toContain('blocks   3: cobblestone 2, glass 1 (not in Palette)');
    expect(text).toMatch(/ok {4}palette .*glass 1/);
    expect(text).toMatch(/FAIL {2}floating .*1 block at \(0, 3, 0\)/);
    expect(text).toContain("1 hard check failed: floating. A Version can't be made until they pass.");
    expect(text).toMatch(/Render: node .*tuff-kit\.ts render \/w\/builds\/cottage\/scratch\/cottage\.litematic --out \/w\/builds\/cottage\/scratch/);
  });
});

describe('tuff-kit catalog', () => {
  it("lists a Palette's Families darkest first, each with its blocks darkest first and its shapes", () => {
    const text = describePalette(testCatalog(), testPalette({ families: ['white_concrete', 'cobblestone', 'spruce', 'nope'] }));
    const order = ['spruce (', 'cobblestone (', 'white_concrete ('].map((f) => text.indexOf(f));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(text).toContain('Not Families in test: nope');
    expect(text.indexOf('spruce_log')).toBeLessThan(text.indexOf('spruce_planks'));
    expect(text).toMatch(/shaped: stairs: spruce_stairs · slab: spruce_slab · fence: spruce_fence/);
  });
});
