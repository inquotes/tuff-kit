/**
 * Saved Views on disk: one JSON file per View (format in `scene/viewFile.ts`).
 *
 * Where they live:
 * - `--views-dir <path>` when given;
 * - else, running from the repository (not packaged): `renderer/views/`, so Views saved while
 *   working on a build are files in the repo that agent Renders can use later;
 * - else (packaged): `views/` in the app's user-data folder.
 * Bundled default Views (the `views/` folder shipped with the app) are read too, read-only; a
 * saved View with the same file name wins over a bundled one.
 */

import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { View } from '../scene/view.ts';
import { checkViewName, parseViewFile, serializeView, viewFileName, VIEW_FILE_EXTENSION } from '../scene/viewFile.ts';
import type { SavedViewEntry, ViewListing, ViewSaveResult } from '../preload/api.ts';

export interface ViewFolders {
  /** Read and written. */
  readonly user: string;
  /** Read only (defaults shipped with the app); may not exist. */
  readonly bundled: readonly string[];
}

/** The renderer package folder when running from the repository (the folder holding its package.json). */
export function repositoryRoot(from: string): string | undefined {
  let dir = resolve(from);
  for (let i = 0; i < 6; i++) {
    const manifest = join(dir, 'package.json');
    if (existsSync(manifest)) {
      try {
        const name = (JSON.parse(readFileSync(manifest, 'utf8')) as { name?: unknown }).name;
        if (name === 'tuff-kit-renderer') return dir;
      } catch {
        // Not ours; keep looking up.
      }
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}

export function resolveViewFolders(options: {
  readonly explicit: string | undefined;
  readonly packaged: boolean;
  /** Where the built main script is (`import.meta.dirname`). */
  readonly mainDir: string;
  readonly userData: string;
  /** `process.resourcesPath` when packaged. */
  readonly resources: string | undefined;
  readonly appPath: string;
}): ViewFolders {
  const repo = options.packaged ? undefined : repositoryRoot(options.mainDir);
  const repoViews = repo === undefined ? undefined : join(repo, 'views');
  const user = options.explicit ?? repoViews ?? join(options.userData, 'views');
  const bundled = [
    ...(options.resources === undefined ? [] : [join(options.resources, 'views')]),
    join(options.appPath, 'views'),
    ...(repoViews === undefined ? [] : [repoViews]),
  ].filter((dir, i, all) => dir !== user && all.indexOf(dir) === i);
  return { user, bundled };
}

export class ViewStore {
  constructor(private readonly folders: ViewFolders) {}

  get dir(): string {
    return this.folders.user;
  }

  async list(): Promise<ViewListing> {
    const problems: string[] = [];
    const byFile = new Map<string, SavedViewEntry>();
    for (const [dir, readOnly] of [...this.folders.bundled.map((d) => [d, true] as const), [this.folders.user, false] as const]) {
      let names: string[];
      try {
        names = (await readdir(dir)).filter((n) => n.toLowerCase().endsWith(VIEW_FILE_EXTENSION)).sort();
      } catch {
        continue;
      }
      for (const file of names) {
        let text: string;
        try {
          text = await readFile(join(dir, file), 'utf8');
        } catch (error) {
          problems.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
          continue;
        }
        const parsed = parseViewFile(text, file);
        if (!parsed.ok) problems.push(parsed.message);
        else if (checkViewName(parsed.view.name)?.includes('built-in')) problems.push(`${file}: "${parsed.view.name}" is the name of a built-in View`);
        else byFile.set(file.toLowerCase(), { view: parsed.view, file, readOnly });
      }
    }
    const views = [...byFile.values()].sort((a, b) => a.view.name.localeCompare(b.view.name, undefined, { sensitivity: 'base' }));
    return { dir: this.folders.user, views, problems };
  }

  /** Writes a View under its name's file; refuses to overwrite unless `replace`. */
  async save(view: View, replace: boolean): Promise<ViewSaveResult> {
    const problem = checkViewName(view.name);
    if (problem !== undefined) return { ok: false, reason: 'invalid', message: problem };
    const file = viewFileName(view.name)!;
    const path = join(this.folders.user, file);
    if (!replace && existsSync(path)) return { ok: false, reason: 'exists', message: `A View named like "${view.name}" exists (${file}).` };
    try {
      await mkdir(this.folders.user, { recursive: true });
      await writeFile(path, serializeView({ ...view, name: view.name.trim() }));
    } catch (error) {
      return { ok: false, reason: 'io', message: `Could not write ${path}: ${error instanceof Error ? error.message : String(error)}` };
    }
    return { ok: true, file };
  }

  async rename(file: string, newName: string, replace: boolean): Promise<ViewSaveResult> {
    const from = this.pathOf(file);
    if (from === undefined) return { ok: false, reason: 'invalid', message: `Not a saved View: ${file}` };
    let parsed;
    try {
      parsed = parseViewFile(await readFile(from, 'utf8'), file);
    } catch (error) {
      return { ok: false, reason: 'io', message: error instanceof Error ? error.message : String(error) };
    }
    if (!parsed.ok) return { ok: false, reason: 'invalid', message: parsed.message };
    const problem = checkViewName(newName);
    if (problem !== undefined) return { ok: false, reason: 'invalid', message: problem };
    const target = viewFileName(newName)!;
    const to = join(this.folders.user, target);
    const sameFile = target.toLowerCase() === file.toLowerCase();
    if (!sameFile && !replace && existsSync(to)) return { ok: false, reason: 'exists', message: `A View named like "${newName}" exists (${target}).` };
    try {
      await writeFile(sameFile ? from : to, serializeView({ ...parsed.view, name: newName.trim() }));
      if (!sameFile) await unlink(from);
      else if (target !== file) await rename(from, to);
    } catch (error) {
      return { ok: false, reason: 'io', message: error instanceof Error ? error.message : String(error) };
    }
    return { ok: true, file: target };
  }

  async remove(file: string): Promise<{ ok: boolean; message?: string }> {
    const path = this.pathOf(file);
    if (path === undefined) return { ok: false, message: `Not a saved View: ${file}` };
    try {
      await unlink(path);
      return { ok: true };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  }

  /** Only plain file names inside the user folder: never a path from the window. */
  private pathOf(file: string): string | undefined {
    if (!/^[a-z0-9][a-z0-9-]*\.json$/i.test(file)) return undefined;
    return join(this.folders.user, file);
  }
}
