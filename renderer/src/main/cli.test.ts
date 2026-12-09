import { describe, expect, it } from 'vitest';
import { CliError, DEFAULT_SHOT_TIMEOUT_MS, parseLaunchArgs, parseSize, userArgs } from './cli';

const cwd = '/work';

describe('userArgs', () => {
  it('drops the app path when run as `electron <app>`', () => {
    expect(userArgs(['/usr/bin/electron', 'out/main/index.js', 'a.litematic'], true)).toEqual(['a.litematic']);
  });
  it('drops only the executable when packaged', () => {
    expect(userArgs(['/opt/tuff-kit-viewer', 'a.litematic'], false)).toEqual(['a.litematic']);
  });
});

describe('parseLaunchArgs', () => {
  it('accepts nothing', () => {
    expect(parseLaunchArgs([], cwd)).toEqual({ schematicPath: undefined, clientJarPath: undefined, shot: undefined });
  });

  it('resolves the Schematic and jar against the working directory', () => {
    const args = parseLaunchArgs(['house.litematic', '--client-jar', '../mc.jar'], cwd);
    expect(args.schematicPath).toBe('/work/house.litematic');
    expect(args.clientJarPath).toBe('/mc.jar');
  });

  it('keeps absolute paths and accepts --flag=value', () => {
    const args = parseLaunchArgs(['--client-jar=/jars/c.jar', '/b/house.litematic'], cwd);
    expect(args).toMatchObject({ schematicPath: '/b/house.litematic', clientJarPath: '/jars/c.jar' });
  });

  it('accepts a file:// URL, as a Linux file manager passes it', () => {
    expect(parseLaunchArgs(['file:///b/my%20house.litematic'], cwd).schematicPath).toBe('/b/my house.litematic');
  });

  it("ignores Chromium's switches", () => {
    const args = parseLaunchArgs(['--no-sandbox', '--enable-logging=stderr', 'a.litematic', '-psn_0_1'], cwd);
    expect(args.schematicPath).toBe('/work/a.litematic');
  });

  it('treats everything after -- as a path', () => {
    expect(parseLaunchArgs(['--', '--odd name.litematic'], cwd).schematicPath).toBe('/work/--odd name.litematic');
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
      out: '/work/out/a.png',
      view: 'top-ortho',
      width: 640,
      height: 480,
      transparent: true,
      timeoutMs: 5000,
    });
  });

  it('defaults the screenshot options', () => {
    expect(parseLaunchArgs(['a.litematic', '--shot=a.png'], cwd).shot).toEqual({
      out: '/work/a.png',
      view: undefined,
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
    expect(() => parseLaunchArgs(['a.litematic', '--view', 'top'], cwd)).toThrow(/only work together with --shot/);
  });

  it('rejects a bad timeout', () => {
    expect(() => parseLaunchArgs(['a.litematic', '--shot', 'a.png', '--timeout', 'soon'], cwd)).toThrow(CliError);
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
    expect(parseLaunchArgs(['--views-dir', 'my-views'], cwd).viewsDir).toBe('/work/my-views');
    expect(parseLaunchArgs(['a.litematic', '--shot', 'a.png', '--views-dir=/v'], cwd).viewsDir).toBe('/v');
  });

  it('parses a UI script run', () => {
    const args = parseLaunchArgs(['a.litematic', '--ui-script', 'steps.json', '--ui-out', 'out/w.png', '--size', '1000x700', '--timeout', '30'], cwd);
    expect(args.uiScript).toEqual({ script: '/work/steps.json', out: '/work/out/w.png', width: 1000, height: 700, timeoutMs: 30_000 });
    expect(args.shot).toBeUndefined();
  });

  it('needs --ui-out with --ui-script, and not together with --shot', () => {
    expect(() => parseLaunchArgs(['--ui-script', 's.json'], cwd)).toThrow(/--ui-out/);
    expect(() => parseLaunchArgs(['a.litematic', '--ui-script', 's.json', '--ui-out', 'w.png', '--shot', 'a.png'], cwd)).toThrow(/together/);
  });
});
