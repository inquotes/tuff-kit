/**
 * Main-process side of a headless launch (`pnpm shot`, `tuff-kit render`): echoes the window's
 * console, writes each requested PNG or MP4, and exits with 0 on success or 1 on failure or timeout.
 *
 * Named renders replace their destination via rename. Studio reserves each new copy with wx.
 * One line `Render written: <path>` per file goes to stdout.
 */

import { randomBytes } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { app, type WebContents } from 'electron';
import type { ShotRequest } from '../preload/api.ts';
import { writeStudioExport } from './studio.ts';
import type { ShotArgs } from './cli.ts';

export class ShotSession {
  readonly request: ShotRequest;
  private finished = false;
  private readonly written = new Set<number>();
  private readonly args: ShotArgs;

  constructor(args: ShotArgs) {
    this.args = args;
    this.request = {
      cutaway: args.cutaway,
      studio: args.studio,
      orbit: args.orbit,
      meadow: args.meadow,
      views: args.renders.map((r) => r.view),
      width: args.width,
      height: args.height,
      transparent: args.transparent,
    };
  }

  /** Starts the timeout. */
  start(): void {
    const timer = setTimeout(() => {
      const done = this.written.size;
      const total = this.args.renders.length;
      this.fail(`Timed out after ${this.args.timeoutMs / 1000} s with ${done} of ${total} Render${total === 1 ? '' : 's'} written`);
    }, this.args.timeoutMs);
    timer.unref();
  }

  watch(contents: WebContents): void {
    contents.on('console-message', ({ level, message, sourceId, lineNumber }) => {
      const where = sourceId === '' ? '' : ` (${sourceId.replace(/^.*\//, '')}:${lineNumber})`;
      process.stderr.write(`[window ${level}] ${message}${where}\n`);
    });
    contents.on('preload-error', (_event, path, error) => this.fail(`Preload script ${path} failed: ${error.stack ?? error.message}`));
    contents.on('did-fail-load', (_event, code, description, url) => this.fail(`Could not load ${url}: ${description} (${code})`));
    contents.on('render-process-gone', (_event, details) => this.fail(`The window's process ended: ${details.reason}`));
  }

  async write(index: number, bytes: Uint8Array): Promise<void> {
    if (this.finished) return;
    const target = this.args.renders[index];
    if (target === undefined || this.written.has(index)) {
      this.fail(`The window sent Render ${index}, which was not asked for or came twice`);
      return;
    }
    const temporary = join(dirname(target.out), `.${basename(target.out)}.${randomBytes(4).toString('hex')}.tmp`);
    let written = target.out;
    try {
      await mkdir(dirname(target.out), { recursive: true });
      if (this.args.studio || this.args.orbit) {
        written = await writeStudioExport(target.out, bytes);
      } else {
        await writeFile(temporary, bytes);
        await rename(temporary, target.out);
      }
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined);
      this.fail(`Could not write ${target.out}: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    if (this.finished) return;
    this.written.add(index);
    process.stdout.write(`Render written: ${written}\n`);
    if (this.written.size === this.args.renders.length) {
      this.finished = true;
      app.exit(0);
    }
  }

  fail(message: string): void {
    if (this.finished) return;
    this.finished = true;
    process.stderr.write(`shot failed: ${message}\n`);
    app.exit(1);
  }
}
