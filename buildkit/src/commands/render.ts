/**
 * `tuff-kit render`: Renders a Schematic from several Views into a folder, one PNG per View.
 */

import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Command, CommandIo } from '../command.ts';
import { UsageError } from '../command.ts';
import { DEFAULT_RENDER_SIZE, DEFAULT_RENDER_TIMEOUT_MS, DEFAULT_VIEWS, render, type RenderOptions } from '../render.ts';

const USAGE = `usage: tuff-kit render <file.litematic> --out <dir> [--views <a,b,…>] [--size <W>x<H>]
                      [--timeout <seconds>] [--client-jar <path>] [--verbose]

Renders the Schematic from each View into <dir> as <stem>.<view>.png, with the renderer
in this tuff-kit checkout (rebuilt first if its sources changed), and prints each path.

  --out <dir>        folder for the PNGs (made if missing)
  --views <a,b,…>    Views to Render, by name: the saved Views in renderer/views/ or the
                     built-in ones (default: ${DEFAULT_VIEWS.join(',')})
  --size <W>x<H>     size of every Render in pixels (default: ${DEFAULT_RENDER_SIZE.width}x${DEFAULT_RENDER_SIZE.height})
  --timeout <s>      give up after this many seconds (default: ${DEFAULT_RENDER_TIMEOUT_MS / 1000})
  --client-jar <p>   a Minecraft client jar other than the one found by itself
  --verbose          show the renderer's own output as it runs

Exits 0 when every PNG is written; otherwise non-zero, with the reason on stderr.`;

export function parseSize(text: string): { width: number; height: number } {
  const match = /^(\d+)x(\d+)$/i.exec(text.trim());
  const width = Number(match?.[1]);
  const height = Number(match?.[2]);
  if (!match || width < 16 || height < 16 || width > 8192 || height > 8192) {
    throw new UsageError(`--size must look like 1024x768 (each side 16 to 8192), not "${text}"`);
  }
  return { width, height };
}

export function parseViews(text: string): string[] {
  const views = text
    .split(',')
    .map((v) => v.trim())
    .filter((v) => v !== '');
  if (views.length === 0) throw new UsageError(`--views needs at least one View name, not "${text}"`);
  const repeated = views.find((v, i) => views.indexOf(v) !== i);
  if (repeated !== undefined) throw new UsageError(`--views names "${repeated}" twice`);
  return views;
}

export interface RenderCommandArgs {
  readonly options: Omit<RenderOptions, 'onLog'>;
  readonly verbose: boolean;
}

/** Reads the command line of `tuff-kit render`. Pure; paths resolve against `cwd`. */
export function parseRenderArgs(args: readonly string[], cwd: string): RenderCommandArgs {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      options: {
        out: { type: 'string', short: 'o' },
        views: { type: 'string' },
        size: { type: 'string' },
        timeout: { type: 'string' },
        'client-jar': { type: 'string' },
        verbose: { type: 'boolean', short: 'v' },
      },
    });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  const { values, positionals } = parsed;
  if (positionals.length === 0) throw new UsageError('name the .litematic file to Render');
  if (positionals.length > 1) throw new UsageError(`Render one Schematic at a time (got ${positionals.join(', ')})`);
  if (values.out === undefined || values.out === '') throw new UsageError('--out <dir> is required');

  let timeoutMs: number | undefined;
  if (values.timeout !== undefined) {
    const seconds = Number(values.timeout);
    if (!(seconds > 0 && Number.isFinite(seconds))) throw new UsageError(`--timeout must be a positive number of seconds, not "${values.timeout}"`);
    timeoutMs = seconds * 1000;
  }

  const options: Omit<RenderOptions, 'onLog'> = {
    schematic: resolve(cwd, positionals[0]!),
    outDir: resolve(cwd, values.out),
    views: values.views === undefined ? DEFAULT_VIEWS : parseViews(values.views),
    size: values.size === undefined ? DEFAULT_RENDER_SIZE : parseSize(values.size),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
    ...(values['client-jar'] === undefined ? {} : { clientJar: resolve(cwd, values['client-jar']) }),
  };
  return { options, verbose: values.verbose === true };
}

export const renderCommand: Command = {
  name: 'render',
  summary: 'Render a Schematic from several Views into PNGs',
  usage: USAGE,
  async run(args: readonly string[], io: CommandIo): Promise<number> {
    const { options, verbose } = parseRenderArgs(args, io.cwd);
    const result = await render({ ...options, ...(verbose ? { onLog: (line: string) => io.stderr(`  ${line}\n`) } : {}) });
    for (const file of result.files) io.stdout(`${file.path}\n`);
    if (verbose) io.stderr(`Rendered ${result.files.length} View(s) in ${(result.ms / 1000).toFixed(1)} s${result.rebuilt ? ' (renderer rebuilt)' : ''}\n`);
    return 0;
  },
};
