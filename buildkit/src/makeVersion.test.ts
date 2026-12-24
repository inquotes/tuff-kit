// make-version end to end: a real Workspace, real build scripts run by node, the real catalog.
// Skipped when the Target version's client jar isn't installed.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseLitematic } from '../../renderer/src/core/schematic/index.ts';
import { localClientCandidates } from '../../renderer/src/node/gamefiles/index.ts';
import { initWorkspace } from '../../renderer/src/node/workspace/index.ts';
import { main, type CommandIo } from './cli.ts';
import { makeVersion, VersionRefused } from './commands/makeVersion.ts';

const hasClient = localClientCandidates('26.3').some(client => existsSync(client.path));
const CHECKOUT = resolve(import.meta.dirname, '..', '..');

const SCRIPT = `import { openBuild } from 'buildkit';
const b = await openBuild(import.meta.dirname);
b.fill([0, 0, 0], [4, 0, 4], b.mix(['cobblestone', 'mossy_cobblestone'], { seed: 1 }));
b.hollowBox([0, 1, 0], [4, 3, 4], 'spruce_planks', { top: false, bottom: false });
b.door([2, 1, 4], 'spruce', { outside: 'south' });
b.gableRoof([0, 3, 0], [4, 3, 4], 'spruce');
__EXTRA__
await b.save();
`;

describe.skipIf(!hasClient)('make-version', () => {
  let workspace: string;
  const build = (name: string, extra = '', palette = 'tudor'): string => {
    const dir = join(workspace, 'builds', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'brief.md'), `---\nname: ${name}\npalette: ${palette}\nsize: 7x8x7\n---\nA hut.\n`);
    writeFileSync(join(dir, 'build.ts'), SCRIPT.replace('__EXTRA__', extra));
    return dir;
  };
  const refusal = async (dir: string): Promise<string> => {
    try {
      await makeVersion(dir, { git: { commit: 'abc', dirty: false } });
    } catch (e) {
      expect(e).toBeInstanceOf(VersionRefused);
      return (e as Error).message;
    }
    throw new Error('make-version did not refuse');
  };

  beforeAll(async () => {
    workspace = mkdtempSync(join(tmpdir(), 'buildkit-workspace-'));
    await initWorkspace(workspace, { checkout: CHECKOUT });
    writeFileSync(join(workspace, 'palettes', 'tudor.yaml'), 'name: tudor\nversion: "26.3"\nfamilies: [cobblestone, spruce]\nstrict: false\n');
    writeFileSync(join(workspace, 'palettes', 'strict.yaml'), 'name: strict\nversion: "26.3"\nfamilies: [cobblestone]\nstrict: true\n');
  });
  afterAll(() => rmSync(workspace, { recursive: true, force: true }));

  it('looks up blocks and makes a Technical Version without a Palette', async () => {
    const dir = build('collector');
    writeFileSync(join(dir, 'brief.md'), '---\nname: collector\nbuildType: technical\n---\nCollect eggs.\n');
    writeFileSync(join(dir, 'build.ts'), `import { openBuild } from 'buildkit';
const b = await openBuild(import.meta.dirname);
b.setBlock([0, 0, 0], 'chest');
b.hollowBox([-1, 1, -1], [1, 4, 1], 'glass', { bottom: false });
b.setBlock([0, 1, 0], 'hopper[facing=down]');
b.addEntity([0.5, 2, 0.5], 'chicken');
await b.save();`);
    const out: string[] = [];
    const io = { cwd: workspace, stdout: (s: string) => out.push(s), stderr: (s: string) => out.push(s) };
    expect(await main(['catalog', '--build', dir, 'hopper'], io)).toBe(0);
    expect(out.join('')).toMatch(/No Palette selected[\s\S]+hopper/);
    const made = await makeVersion(dir, { git: { commit: 'abc', dirty: false } });
    expect(made.report.palette).toBeUndefined();
    expect(made.report.checks.map(c => c.name)).toEqual(['size', 'floating']);
    const schematic = parseLitematic(readFileSync(made.schematic));
    expect(schematic.description).not.toContain('Palette');
    expect(schematic.regions[0]?.entities[0]?.nbt.id).toBe('minecraft:chicken');
    const notes = readFileSync(made.notes, 'utf8');
    expect(notes).toContain('- Palette: none');
    expect(notes).toContain('## Functional validation');
    expect(notes).toContain('scratch/simulation.json');
    expect(notes).not.toMatch(/bridging|role plan/);
  });

  it('makes v001 then v002, named inside, with notes, and never overwrites', async () => {
    const dir = build('hut');
    const now = new Date('2026-12-09T12:00:00Z');
    const first = await makeVersion(dir, { now, git: { commit: 'abc123', dirty: true } });
    expect(first.number).toBe(1);
    expect(first.schematic).toBe(join(dir, 'hut_v001.litematic'));
    const read = parseLitematic(readFileSync(first.schematic));
    expect(read.name).toBe('Hut v001');
    expect(read.dataVersion).toBe(5023);
    const notes = readFileSync(first.notes, 'utf8');
    expect(notes).toMatch(/^# Hut v001\n/);
    expect(notes).toContain('- tuff-kit: abc123 (the checkout had uncommitted changes)');
    expect(notes).toContain('- Palette: tudor (strict: false): cobblestone, spruce');
    expect(notes).toMatch(/- Size: 7 x \d+ x 7 \(W x H x D\); the Brief allows 7 x 8 x 7/);
    expect(notes).toMatch(/by Family: spruce \d+, cobblestone \d+/);
    expect(notes).toContain('## Player experience');
    expect(notes).toContain('## Which blocks went where, and why');
    expect(notes).toContain('## What changed since the last Version');
    expect(notes).toContain('each role, its blocks with their values');
    expect(notes).toContain('"First Version." and the approach');
    expect(notes).toContain('End with what you saw in the last Renders and left as it is.');
    expect(existsSync(join(dir, 'scratch', 'hut.litematic'))).toBe(false);

    const second = await makeVersion(dir, { git: { commit: 'abc123', dirty: false } });
    expect(second.number).toBe(2);
    expect(readFileSync(second.notes, 'utf8')).toContain('What changed since hut_v001');
    expect(readFileSync(second.notes, 'utf8')).toContain('one line per Feedback item');
    expect(readdirSync(dir).filter((f) => f.startsWith('hut_v')).sort()).toEqual(['hut_v001.litematic', 'hut_v001.notes.md', 'hut_v002.litematic', 'hut_v002.notes.md']);
  });

  it('refuses when a hard check fails, and writes nothing', async () => {
    const dir = build('floaty', "b.setBlock([0, 7, 0], 'cobblestone');");
    expect(await refusal(dir)).toMatch(/A hard check failed[\s\S]*FAIL {2}floating/);
    expect(readdirSync(dir).some((f) => f.includes('_v'))).toBe(false);
    const strict = build('strict-hut', '', 'strict');
    expect(await refusal(strict)).toMatch(/FAIL {2}palette .*spruce/);
  });

  it('refuses a build script that is not deterministic, or saves other than once', async () => {
    // Differs on the second run for sure, as an unseeded Math.random would most of the time.
    const random = "const { existsSync, writeFileSync } = await import('node:fs'); const again = existsSync('ran'); writeFileSync('ran', ''); b.setBlock([2, 1, 2], again ? 'cobblestone' : 'spruce_planks');";
    expect(await refusal(build('random', random))).toMatch(/different Schematic on its second run/);
    expect(await refusal(build('twice', 'await b.save();'))).toMatch(/called save\(\) 2 times/);
  });

  it('reports a script that throws, with its error', async () => {
    expect(await refusal(build('broken', "b.setBlock([0, 1, 1], 'spruce_stair');"))).toMatch(/failed \(exit code 1\)[\s\S]*Did you mean spruce_stairs/);
  });

  it('runs from the command line', async () => {
    const dir = build('cli-hut');
    const out: string[] = [];
    const err: string[] = [];
    const io: CommandIo = { stdout: (t) => out.push(t), stderr: (t) => err.push(t), cwd: workspace };
    expect(await main(['make-version', 'builds/cli-hut'], io)).toBe(0);
    expect(out.join('')).toMatch(/Made Cli Hut v001:\n.*cli-hut_v001\.litematic\n.*cli-hut_v001\.notes\.md {2}<- fill in/);
    expect(existsSync(join(dir, 'cli-hut_v001.litematic'))).toBe(true);
    const bad = build('cli-floaty', "b.setBlock([0, 7, 0], 'cobblestone');");
    expect(await main(['make-version', bad], { ...io, stdout: () => undefined })).toBe(1);
    expect(err.join('')).toMatch(/no Version made\. A hard check failed/);
  });
});
