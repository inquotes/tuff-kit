/**
 * Main-process side of the dev screenshot harness (`pnpm shot`): echoes the
 * window's console, writes the PNG the window sends, and makes sure the process
 * always exits: 0 with the PNG written, 1 on any failure or on timeout.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { app, type WebContents } from 'electron';
import type { ShotRequest } from '../preload/api';
import type { ShotArgs } from './cli';

export class ShotSession {
  readonly request: ShotRequest;
  private finished = false;

  constructor(private readonly args: ShotArgs) {
    this.request = {
      view: args.view,
      width: args.width,
      height: args.height,
      transparent: args.transparent,
    };
  }

  /** Starts the timeout. */
  start(): void {
    const timer = setTimeout(() => {
      this.fail(`Timed out after ${this.args.timeoutMs / 1000} s without a Render`);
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

  async write(png: Uint8Array): Promise<void> {
    if (this.finished) return;
    try {
      await mkdir(dirname(this.args.out), { recursive: true });
      await writeFile(this.args.out, png);
    } catch (error) {
      this.fail(`Could not write ${this.args.out}: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    this.finished = true;
    process.stdout.write(`Render written: ${this.args.out}\n`);
    app.exit(0);
  }

  fail(message: string): void {
    if (this.finished) return;
    this.finished = true;
    process.stderr.write(`shot failed: ${message}\n`);
    app.exit(1);
  }
}
