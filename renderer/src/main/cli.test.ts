import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CliError, DEFAULT_SHOT_TIMEOUT_MS, parseLaunchArgs, parseRenderTarget, parseSize, userArgs } from './cli.ts';

const cwd = resolve('/work');

describe('userArgs', () => {
  it('drops the app path when run as `electron <app>`', () => {
    expect(userArgs(['/usr/bin/electron', 'out/main/index.js', 'a.litematic'], true)).toEqual(['a.litematic']);
  });
  it('drops only the executable when packaged', () => {
    expect(userArgs(['/opt/tuff-kit-viewer', 'a.litematic'], false)).toEqual(['a.litematic']);
  });
});

describe('parseLaunchArgs', () => {
  it('passes a saved cutaway to one transparent Render with its own View', () => {
    const cutaway = JSON.stringify({ selection: { layers: [1, 2] }, view: 'top-ortho' });
    const args = ['room.litematic', '--shot', 'floor.png', '--cutaway', cutaway];
    expect(parseLaunchArgs(args, cwd).shot).toMatchObject({ cutaway, transparent: true });
    expect(() => parseLaunchArgs([...args, '--view', 'front'], cwd)).toThrow(/cutaway/);
    expect(() => parseLaunchArgs([...args, '--meadow'], cwd)).toThrow(/cutaway/);
    expect(() => parseLaunchArgs(['room.litematic', '--cutaway', cutaway], cwd)).toThrow(/cutaway/);
  });

  it('opts into a meadow photograph only for a single opaque shot with its own camera', () => {
    const args = ['house.litematic', '--shot', 'photo.png', '--meadow'];
    expect(parseLaunchArgs(args, cwd).shot?.meadow).toBe(true);
    expect(() => parseLaunchArgs([...args, '--transparent'], cwd)).toThrow(/--meadow/);
    expect(() => parseLaunchArgs([...args, '--view', 'front'], cwd)).toThrow(/--meadow/);
    expect(() => parseLaunchArgs(['house.litematic', '--render', 'front=photo.png', '--meadow'], cwd)).toThrow(/--meadow/);
  });

  it('accepts nothing', () => {
    expect(parseLaunchArgs([], cwd)).toEqual({ schematicPath: undefined, clientJarPath: undefined, shot: undefined });
  });

  it('resolves the Schematic and jar against the working directory', () => {
    const args = parseLaunchArgs(['house.litematic', '--client-jar', '../mc.jar'], cwd);
    expect(args.schematicPath).toBe(join(cwd, 'house.litematic'));
    expect(args.clientJarPath).toBe(resolve('/mc.jar'));
  });

  it('keeps absolute paths and accepts --flag=value', () => {
    const args = parseLaunchArgs(['--client-jar=/jars/c.jar', '/b/house.litematic'], cwd);
    expect(args).toMatchObject({ schematicPath: '/b/house.litematic', clientJarPath: '/jars/c.jar' });
  });

  it('decodes a file URL from a file manager', () => {
    const file = resolve('/b/my house.litematic');
    expect(parseLaunchArgs([pathToFileURL(file).href], cwd).schematicPath).toBe(file);
  });

  it("ignores Chromium's switches", () => {
    const args = parseLaunchArgs(['--no-sandbox', '--enable-logging=stderr', 'a.litematic', '-psn_0_1'], cwd);
    expect(args.schematicPath).toBe(join(cwd, 'a.litematic'));
  });

  it('treats everything after -- as a path', () => {
    expect(parseLaunchArgs(['--', '--odd name.litematic'], cwd).schematicPath).toBe(join(cwd, '--odd name.litematic'));
  });

  it('rejects a flag without its value', () => {
    expect(() => parseLaunchArgs(['--client-jar'], cwd)).toThrow(CliError);
    expect(() => parseLaunchArgs(['--client-jar='], cwd)).toThrow(CliError);
  });

  it('rejects two Schematics', () => {
    expect(() => parseLaunchArgs(['a.litematic', 'b.litematic'], cwd)).toThrow(/one Schematic/);
  });

  it('parses a screenshot request', () => {
    const args = parseLaunchArgs(
      ['a.litematic', '--shot', 'out/a.png', '--view', 'top-ortho', '--size', '640x480', '--transparent', '--timeout', '5'],
      cwd,
    );
    expect(args.shot).toEqual({
      renders: [{ view: 'top-ortho', out: join(cwd, 'out', 'a.png') }],
      width: 640,
      height: 480,
      transparent: true,
      timeoutMs: 5000,
    });
  });

  it('defaults the screenshot options', () => {
    expect(parseLaunchArgs(['a.litematic', '--shot=a.png'], cwd).shot).toEqual({
      renders: [{ view: undefined, out: join(cwd, 'a.png') }],
      width: undefined,
      height: undefined,
      transparent: false,
      timeoutMs: DEFAULT_SHOT_TIMEOUT_MS,
    });
  });

  it('needs a Schematic for a screenshot', () => {
    expect(() => parseLaunchArgs(['--shot', 'a.png'], cwd)).toThrow(/needs a Schematic/);
  });

  it('rejects screenshot options without --shot', () => {
    expect(() => parseLaunchArgs(['a.litematic', '--view', 'top'], cwd)).toThrow(/only work together with --shot or --render/);
  });

  it('rejects a bad timeout', () => {
    expect(() => parseLaunchArgs(['a.litematic', '--shot', 'a.png', '--timeout', 'soon'], cwd)).toThrow(CliError);
  });
});

describe('several Renders in one launch (--render)', () => {
  it('keeps every --render in order, with the shared options', () => {
    const args = parseLaunchArgs(
      ['a.litematic', '--render', 'front-left=r/a.front-left.png', '--render=top=/abs/a.top.png', '--size', '1024x768', '--timeout', '90'],
      cwd,
    );
    expect(args.shot).toEqual({
      renders: [
        { view: 'front-left', out: join(cwd, 'r', 'a.front-left.png') },
        { view: 'top', out: '/abs/a.top.png' },
      ],
      width: 1024,
      height: 768,
      transparent: false,
      timeoutMs: 90_000,
    });
  });

  it('splits at the first =, so the path may hold one', () => {
    expect(parseRenderTarget('side=out/a=b.png', (p) => `/w/${p}`)).toEqual({ view: 'side', out: '/w/out/a=b.png' });
  });

  it.each(['front-left', '=a.png', 'top=', ' =a.png'])('rejects --render %s', (text) => {
    expect(() => parseLaunchArgs(['a.litematic', '--render', text], cwd)).toThrow(CliError);
  });

  it('rejects two Renders to one file', () => {
    expect(() => parseLaunchArgs(['a.litematic', '--render', 'top=a.png', '--render', 'side=./a.png'], cwd)).toThrow(/same file/);
  });

  it('needs a Schematic', () => {
    expect(() => parseLaunchArgs(['--render', 'top=a.png'], cwd)).toThrow(/--render needs a Schematic/);
  });

  it('does not mix with --shot, --view or --ui-script', () => {
    expect(() => parseLaunchArgs(['a.litematic', '--render', 'top=a.png', '--shot', 'b.png'], cwd)).toThrow(/not both/);
    expect(() => parseLaunchArgs(['a.litematic', '--render', 'top=a.png', '--view', 'side'], cwd)).toThrow(/--view only works with --shot/);
    expect(() => parseLaunchArgs(['a.litematic', '--render', 'top=a.png', '--ui-script', 's.json', '--ui-out', 'w.png'], cwd)).toThrow(
      /--ui-script/,
    );
  });
});

describe('parseSize', () => {
  it('reads WxH', () => {
    expect(parseSize('1280x800')).toEqual({ width: 1280, height: 800 });
    expect(parseSize('64X64')).toEqual({ width: 64, height: 64 });
  });
  it.each(['1280', '0x10', '10x', 'x10', '-5x5', '20000x10', '12.5x10'])('rejects %s', (text) => {
    expect(() => parseSize(text)).toThrow(CliError);
  });
});

describe('views folder and the UI script harness', () => {
  it('reads --views-dir in any mode', () => {
    expect(parseLaunchArgs(['--views-dir', 'my-views'], cwd).viewsDir).toBe(join(cwd, 'my-views'));
    expect(parseLaunchArgs(['a.litematic', '--shot', 'a.png', '--views-dir=/v'], cwd).viewsDir).toBe('/v');
  });

  it('parses a UI script run', () => {
    const args = parseLaunchArgs(['a.litematic', '--ui-script', 'steps.json', '--ui-out', 'out/w.png', '--size', '1000x700', '--timeout', '30'], cwd);
    expect(args.uiScript).toEqual({
      script: join(cwd, 'steps.json'), out: join(cwd, 'out', 'w.png'), width: 1000, height: 700, timeoutMs: 30_000,
    });
    expect(args.shot).toBeUndefined();
  });

  it('needs --ui-out with --ui-script, and not together with --shot', () => {
    expect(() => parseLaunchArgs(['--ui-script', 's.json'], cwd)).toThrow(/--ui-out/);
    expect(() => parseLaunchArgs(['a.litematic', '--ui-script', 's.json', '--ui-out', 'w.png', '--shot', 'a.png'], cwd)).toThrow(/together/);
  });

  it('takes a Workspace for the UI script run only', () => {
    const args = parseLaunchArgs(['--ui-script', 's.json', '--ui-out', 'w.png', '--workspace', 'ws'], cwd);
    expect(args.uiScript?.workspace).toBe(join(cwd, 'ws'));
    expect(parseLaunchArgs(['--ui-script', 's.json', '--ui-out', 'w.png'], cwd).uiScript).not.toHaveProperty('workspace');
    expect(() => parseLaunchArgs(['a.litematic', '--workspace', '/ws'], cwd)).toThrow(/--ui-script/);
  });
});
