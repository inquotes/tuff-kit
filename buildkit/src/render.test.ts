import { mkdtempSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { helpText, main, type Command, type CommandIo } from './cli.ts';
import { UsageError } from './command.ts';
import { parseRenderArgs, parseSize, parseViews } from './commands/render.ts';
import { DEFAULT_RENDER_SIZE, DEFAULT_VIEWS, failureSummary, renderFileName } from './render.ts';
import { displayPlan, isBuildInput, prunable, sourceFingerprint } from './rendererApp.ts';

describe('parseRenderArgs', () => {
  it('reads the file, Views, folder and size, resolving paths against cwd', () => {
    const cwd = resolve('/b/cottage');
    const { options, verbose } = parseRenderArgs(['cottage_v001.litematic', '--views', 'front-left, top-down', '--out', 'scratch', '--size', '800x600'], cwd);
    expect(options).toEqual({
      schematic: join(cwd, 'cottage_v001.litematic'), outDir: join(cwd, 'scratch'),
      views: ['front-left', 'top-down'], size: { width: 800, height: 600 },
    });
    expect(verbose).toBe(false);
  });

  it('defaults to the four fixed Views and 1024x768', () => {
    const { options } = parseRenderArgs(['/abs/a.litematic', '--out=/r'], '/w');
    expect(options.views).toEqual(DEFAULT_VIEWS);
    expect(options.size).toEqual(DEFAULT_RENDER_SIZE);
    expect(options).not.toHaveProperty('timeoutMs');
  });

  it('reads --timeout, --client-jar and --verbose', () => {
    const cwd = resolve('/w');
    const { options, verbose } = parseRenderArgs(['a.litematic', '-o', 'r', '--timeout', '30', '--client-jar', 'mc.jar', '-v'], cwd);
    expect(options).toMatchObject({ timeoutMs: 30_000, clientJar: join(cwd, 'mc.jar') });
    expect(verbose).toBe(true);
  });

  it.each([
    [[], /name the .litematic/],
    [['a.litematic'], /--out <dir> is required/],
    [['a.litematic', 'b.litematic', '--out', 'r'], /one Schematic at a time/],
    [['a.litematic', '--out', 'r', '--bogus'], /bogus/],
    [['a.litematic', '--out'], /--out/],
    [['a.litematic', '--out', 'r', '--timeout', '0'], /--timeout/],
    [['a.litematic', '--out', 'r', '--views', ','], /at least one View/],
    [['a.litematic', '--out', 'r', '--views', 'top-down,top-down'], /twice/],
    [['a.litematic', '--out', 'r', '--size', '1024'], /--size/],
  ])('rejects %j', (args, message) => {
    expect(() => parseRenderArgs(args, '/w')).toThrow(UsageError);
    expect(() => parseRenderArgs(args, '/w')).toThrow(message);
  });
});

describe('parseSize and parseViews', () => {
  it('reads WxH within limits', () => {
    expect(parseSize('1024x768')).toEqual({ width: 1024, height: 768 });
    expect(parseSize('64X64')).toEqual({ width: 64, height: 64 });
    for (const bad of ['8x8', '9000x10', 'x', '10.5x20']) expect(() => parseSize(bad)).toThrow(UsageError);
  });
  it('splits and trims View names', () => {
    expect(parseViews(' a ,b,,c')).toEqual(['a', 'b', 'c']);
  });
});

describe('renderFileName', () => {
  it('joins the Schematic stem and the View', () => {
    expect(renderFileName('/b/cottage_v001.litematic', 'front-left')).toBe('cottage_v001.front-left.png');
  });
  it('makes a saved View name file-safe', () => {
    expect(renderFileName('a.litematic', 'My Courtyard!')).toBe('a.my-courtyard.png');
    expect(renderFileName('a.litematic', 'side.json')).toBe('a.side.png');
    expect(renderFileName('a.litematic', '!!!')).toBe('a.view.png');
  });
});

describe('failureSummary', () => {
  it('keeps the lines that say why', () => {
    const stderr = 'GPU noise\n[window log] hello\nshot failed: Unknown View "nope". Built-in Views: …\nmore noise\n';
    expect(failureSummary(stderr)).toBe('shot failed: Unknown View "nope". Built-in Views: …');
  });
  it('falls back to the last lines', () => {
    expect(failureSummary('a\nb\nc\n', 2)).toBe('b\nc');
  });
});

describe('displayPlan', () => {
  it('uses the session display when there is one', () => {
    expect(displayPlan({ DISPLAY: ':0' }, 'linux', undefined)).toEqual({ kind: 'direct' });
    expect(displayPlan({ WAYLAND_DISPLAY: 'wayland-0' }, 'linux', undefined)).toEqual({ kind: 'direct' });
  });
  it('falls back to xvfb-run, or says there is no display', () => {
    expect(displayPlan({}, 'linux', '/usr/bin/xvfb-run')).toEqual({ kind: 'xvfb', xvfbRun: '/usr/bin/xvfb-run' });
    const none = displayPlan({ DISPLAY: '' }, 'linux', undefined);
    expect(none.kind).toBe('none');
    expect(none.kind === 'none' && none.message).toMatch(/No display.*xvfb/s);
  });
  it('needs nothing on Windows or macOS', () => {
    expect(displayPlan({}, 'win32', undefined)).toEqual({ kind: 'direct' });
  });
});

describe('renderer builds', () => {
  it('leaves tests out of the fingerprint', () => {
    expect(isBuildInput('src/main/cli.ts')).toBe(true);
    expect(isBuildInput('src/main/cli.test.ts')).toBe(false);
    expect(isBuildInput('src/x/__snapshots__/a.snap')).toBe(false);
  });

  it('changes the fingerprint with sources, not with tests', async () => {
    const root = mkdtempSync(join(tmpdir(), 'buildkit-fp-'));
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'package.json'), '{}');
    writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 1;');
    const first = await sourceFingerprint(root);
    writeFileSync(join(root, 'src', 'a.test.ts'), 'test');
    expect(await sourceFingerprint(root)).toBe(first);
    writeFileSync(join(root, 'src', 'a.ts'), 'export const a = 2;');
    const second = await sourceFingerprint(root);
    expect(second).not.toBe(first);
    utimesSync(join(root, 'src', 'a.ts'), new Date(0), new Date(0));
    expect(await sourceFingerprint(root)).toBe(second);
  });

  it('prunes old builds but never the current one', () => {
    const now = 10_000_000;
    const entries = [
      { name: 'current', mtimeMs: 0 },
      { name: 'old', mtimeMs: now - 3_600_000 },
      { name: 'recent', mtimeMs: now - 60_000 },
      { name: '.tmp-x', mtimeMs: now - 3_600_000 },
    ];
    expect(prunable(entries, 'current', now)).toEqual(['old', '.tmp-x']);
  });
});

describe('the command table', () => {
  const capture = (): { io: CommandIo; out: string[]; err: string[] } => {
    const out: string[] = [];
    const err: string[] = [];
    return { io: { stdout: (t) => out.push(t), stderr: (t) => err.push(t), cwd: '/w' }, out, err };
  };
  const echo: Command = {
    name: 'echo',
    summary: 'Prints its arguments',
    usage: 'usage: tuff-kit echo <words>',
    run: async (args, io) => {
      if (args.length === 0) throw new UsageError('say something');
      if (args[0] === 'boom') throw new Error('it broke');
      io.stdout(args.join(' '));
      return 0;
    },
  };

  it('runs a command by name', async () => {
    const { io, out } = capture();
    expect(await main(['echo', 'hi', 'there'], io, [echo])).toBe(0);
    expect(out).toEqual(['hi there']);
  });

  it('lists the commands, and the real table has render', async () => {
    const { io, err } = capture();
    expect(await main([], io, [echo])).toBe(2);
    expect(err.join('')).toMatch(/echo\s+Prints its arguments/);
    expect(helpText()).toMatch(/render\s+Render a Schematic/);
  });

  it('prints usage for --help and for a usage error, exit 2 for the latter', async () => {
    const help = capture();
    expect(await main(['echo', '--help'], help.io, [echo])).toBe(0);
    expect(help.out.join('')).toMatch(/usage: tuff-kit echo/);
    const bad = capture();
    expect(await main(['echo'], bad.io, [echo])).toBe(2);
    expect(bad.err.join('')).toMatch(/say something[\s\S]*usage: tuff-kit echo/);
  });

  it('reports a failure with exit code 1 and an unknown command with 2', async () => {
    const failed = capture();
    expect(await main(['echo', 'boom'], failed.io, [echo])).toBe(1);
    expect(failed.err.join('')).toBe('tuff-kit echo: it broke\n');
    const unknown = capture();
    expect(await main(['nope'], unknown.io, [echo])).toBe(2);
    expect(unknown.err.join('')).toMatch(/unknown command "nope"/);
  });
});
