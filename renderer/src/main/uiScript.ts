/**
 * Dev harness (`pnpm ui-shot`): drives a hidden window with a script of steps — real mouse and
 * keyboard events, opening files, waiting for conditions — and captures the whole window
 * (toolbar, panels, dialogs and all) as PNGs. Exits 0 once the final capture is written, 1 on any
 * failure or timeout. Never shows the window.
 *
 * Steps file: a JSON array; each step is one object:
 *   {"wait": 300}                              milliseconds
 *   {"waitFor": "<js expression>", "timeout": 20000}   until truthy
 *   {"waitIdle": true}                         until the app has nothing pending (loads, re-meshing)
 *   {"eval": "<js expression>"}                result printed to stdout
 *   {"click": "<css selector>"}                real click at the element's centre
 *   {"clickAt": [x, y] | "<js expression giving [x, y]>", "button": "left", "modifiers": []}
 *   {"drag": {"from": [x, y], "to": [x, y], "steps": 10, "button": "left"}}
 *   {"key": "PageDown", "modifiers": ["control"]}       keyCode names as Electron's accelerators
 *   {"type": "text"}                            typed into the focused element
 *   {"open": "path/to/file.litematic"}          relative to the steps file
 *   {"dialog": "path/out.png" | null}           answer for the next native file or folder dialog (null: cancel)
 *   {"exec": ["node", "x.ts", "arg"], "background": false}
 *                                               runs a program in another process (cwd: the steps file's
 *                                               folder) and waits for it to exit 0; with background, doesn't wait
 *   {"resize": [width, height]}                 window content size
 *   {"capture": "name"}                         <out dir>/<name>.png
 */

import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { app, type BrowserWindow } from 'electron';
import type { UiScriptArgs } from './cli.ts';

type Point = readonly [number, number];
type Step = Record<string, unknown>;

export class UiScriptSession {
  private finished = false;
  private readonly dialogAnswers: (string | null)[] = [];

  constructor(
    readonly args: UiScriptArgs,
    private readonly open: (path: string) => Promise<void>,
  ) {}

  /** The next scripted answer for a native save dialog, or undefined to show the dialog. */
  takeDialogAnswer(): string | null | undefined {
    return this.dialogAnswers.length > 0 ? this.dialogAnswers.shift() : undefined;
  }

  watch(win: BrowserWindow): void {
    const contents = win.webContents;
    contents.on('console-message', ({ level, message }) => {
      process.stderr.write(`[window ${level}] ${message}\n`);
    });
    contents.on('render-process-gone', (_event, details) => this.fail(`The window's process ended: ${details.reason}`));
    contents.on('did-fail-load', (_event, code, description) => this.fail(`Could not load the window: ${description} (${code})`));
  }

  async run(win: BrowserWindow): Promise<void> {
    const timer = setTimeout(() => this.fail(`Timed out after ${this.args.timeoutMs / 1000} s`), this.args.timeoutMs);
    timer.unref();
    try {
      const steps = JSON.parse(await readFile(this.args.script, 'utf8')) as unknown;
      if (!Array.isArray(steps)) throw new Error('The steps file must hold a JSON array');
      await this.waitFor(win, 'window.tuffkitDebug !== undefined && window.tuffkitDebug.started()', 30_000);
      for (const [i, step] of (steps as Step[]).entries()) {
        if (this.finished) return;
        try {
          await this.step(win, step);
        } catch (error) {
          throw new Error(`step ${i + 1} ${JSON.stringify(step)}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      await this.settle(win);
      await this.capture(win, this.args.out);
      this.finished = true;
      process.stdout.write(`Window captured: ${this.args.out}\n`);
      app.exit(0);
    } catch (error) {
      this.fail(error instanceof Error ? error.message : String(error));
    }
  }

  fail(message: string): void {
    if (this.finished) return;
    this.finished = true;
    process.stderr.write(`ui-shot failed: ${message}\n`);
    app.exit(1);
  }

  private async step(win: BrowserWindow, step: Step): Promise<void> {
    const contents = win.webContents;
    const base = dirname(this.args.script);
    const path = (p: string): string => (isAbsolute(p) ? p : resolve(base, p));
    if ('wait' in step) await sleep(Number(step['wait']));
    else if ('waitFor' in step) await this.waitFor(win, String(step['waitFor']), Number(step['timeout'] ?? 20_000));
    else if ('waitIdle' in step) await this.waitFor(win, 'window.tuffkitDebug.idle()', Number(step['timeout'] ?? 30_000));
    else if ('eval' in step) {
      const result: unknown = await contents.executeJavaScript(String(step['eval']), true);
      if (result !== undefined) process.stdout.write(`${JSON.stringify(result)}\n`);
    } else if ('click' in step) {
      const at = (await contents.executeJavaScript(
        `(() => { const e = document.querySelector(${JSON.stringify(step['click'])}); if (!e) return null; e.scrollIntoView({block: 'nearest'}); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`,
      )) as Point | null;
      if (at === null) throw new Error(`no element matches ${String(step['click'])}`);
      this.click(win, at, step);
    } else if ('clickAt' in step) {
      const target = step['clickAt'];
      const at = (Array.isArray(target) ? target : await contents.executeJavaScript(String(target), true)) as Point | null;
      if (!Array.isArray(at)) throw new Error(`clickAt gave ${JSON.stringify(at)}, not [x, y]`);
      this.click(win, at, step);
    } else if ('drag' in step) {
      const d = step['drag'] as { from: Point; to: Point; steps?: number; button?: 'left' | 'right' | 'middle' };
      const button = d.button ?? 'left';
      const n = d.steps ?? 10;
      contents.sendInputEvent({ type: 'mouseMove', x: d.from[0], y: d.from[1] });
      contents.sendInputEvent({ type: 'mouseDown', x: d.from[0], y: d.from[1], button, clickCount: 1 });
      for (let i = 1; i <= n; i++) {
        const x = d.from[0] + ((d.to[0] - d.from[0]) * i) / n;
        const y = d.from[1] + ((d.to[1] - d.from[1]) * i) / n;
        contents.sendInputEvent({ type: 'mouseMove', x, y, button, modifiers: [`${button}buttondown` as 'leftbuttondown'] });
        await sleep(16);
      }
      contents.sendInputEvent({ type: 'mouseUp', x: d.to[0], y: d.to[1], button, clickCount: 1 });
    } else if ('key' in step) {
      const keyCode = String(step['key']);
      const modifiers = (step['modifiers'] as string[] | undefined) ?? [];
      contents.sendInputEvent({ type: 'keyDown', keyCode, modifiers: modifiers as never });
      if (keyCode.length === 1 && !modifiers.some((m) => m === 'control' || m === 'meta' || m === 'alt')) {
        contents.sendInputEvent({ type: 'char', keyCode, modifiers: modifiers as never });
      }
      contents.sendInputEvent({ type: 'keyUp', keyCode, modifiers: modifiers as never });
    } else if ('type' in step) {
      await contents.insertText(String(step['type']));
    } else if ('open' in step) {
      await this.open(path(String(step['open'])));
    } else if ('dialog' in step) {
      const answer = step['dialog'];
      this.dialogAnswers.push(answer === null ? null : path(String(answer)));
    } else if ('exec' in step) {
      const argv = step['exec'];
      if (!Array.isArray(argv) || argv.length === 0 || !argv.every((a) => typeof a === 'string')) throw new Error('exec takes a list of strings');
      const [command, ...args] = argv as string[];
      const child = spawn(command!, args, { cwd: base, stdio: ['ignore', 'inherit', 'inherit'] });
      const done = new Promise<void>((ok, fail) => {
        child.on('error', fail);
        child.on('exit', (code, signal) => (code === 0 ? ok() : fail(new Error(`${command} ended with ${signal ?? `exit code ${code}`}`))));
      });
      if (step['background'] === true) done.catch((error: unknown) => this.fail(`background exec: ${error instanceof Error ? error.message : String(error)}`));
      else await done;
    } else if ('resize' in step) {
      const [w, h] = step['resize'] as Point;
      win.setContentSize(w, h);
      await sleep(200);
    } else if ('capture' in step) {
      await this.settle(win);
      await this.capture(win, join(dirname(this.args.out), `${String(step['capture'])}.png`));
    } else {
      throw new Error('unknown step');
    }
    await this.settle(win);
  }

  private click(win: BrowserWindow, at: Point, step: Step): void {
    const [x, y] = [Math.round(at[0]), Math.round(at[1])];
    const button = (step['button'] as 'left' | 'right' | 'middle' | undefined) ?? 'left';
    const modifiers = ((step['modifiers'] as string[] | undefined) ?? []) as never;
    const contents = win.webContents;
    contents.sendInputEvent({ type: 'mouseMove', x, y, modifiers });
    contents.sendInputEvent({ type: 'mouseDown', x, y, button, clickCount: 1, modifiers });
    contents.sendInputEvent({ type: 'mouseUp', x, y, button, clickCount: 1, modifiers });
  }

  private async waitFor(win: BrowserWindow, expression: string, timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      let ok = false;
      try {
        ok = Boolean(await win.webContents.executeJavaScript(`(() => { try { return Boolean(${expression}); } catch { return false; } })()`));
      } catch {
        ok = false;
      }
      if (ok) return;
      if (Date.now() > deadline) throw new Error(`waited ${timeoutMs} ms for ${expression}`);
      await sleep(50);
    }
  }

  /** Lets the window finish what the last step started: pending work, then two painted frames. */
  private async settle(win: BrowserWindow): Promise<void> {
    await this.waitFor(win, 'window.tuffkitDebug === undefined || window.tuffkitDebug.idle()', 60_000);
    await win.webContents.executeJavaScript(
      'new Promise((done) => { const t = setTimeout(done, 250); requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(t); done(); })); })',
    );
    await sleep(60);
  }

  private async capture(win: BrowserWindow, out: string): Promise<void> {
    const image = await win.webContents.capturePage();
    if (image.isEmpty()) throw new Error('the window capture came back empty');
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, image.toPNG());
    process.stdout.write(`captured ${out} (${image.getSize().width}x${image.getSize().height})\n`);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}
