import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { checkedPhoto, photoFileName, photoNameProblem, type PhotoExport, type SavedPhoto } from '../core/photo.ts';
import type { StudioRef } from '../preload/api.ts';
import type { WorkspaceService } from './workspaceService.ts';
import { readSchematic } from './openSchematic.ts';

function checkName(name: string): void {
  if (typeof name !== 'string' || photoNameProblem(name)) throw new Error('Invalid photograph name.');
}

async function directory(parent: string, child: string): Promise<string> {
  const folder = join(parent, child);
  try { await mkdir(folder); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
  }
  if (!(await lstat(folder)).isDirectory()) throw new Error('Expected a folder, without links, at ' + folder);
  return folder;
}

/** All paths are derived from a checked, complete Version in the active Workspace. */
export class StudioFiles {
  private readonly service: Pick<WorkspaceService, 'versionFile' | 'current'>;
  constructor(service: Pick<WorkspaceService, 'versionFile' | 'current'>) { this.service = service; }

  private async source(ref: StudioRef): Promise<string> {
    const result = await this.service.versionFile(ref.build, ref.number);
    if (!result.ok) throw new Error(result.message);
    const build = dirname(result.file);
    const workspace = this.service.current;
    if (!workspace || resolve(ref.workspace) !== resolve(workspace) || dirname(dirname(build)) !== resolve(workspace)) {
      throw new Error('The Workspace changed. Reopen the Build.');
    }
    for (const path of [dirname(build), build]) {
      if (!(await lstat(path)).isDirectory()) throw new Error('Studio requires a Build inside the Workspace.');
    }
    return result.file;
  }

  async load(ref: StudioRef) {
    const file = await this.source(ref);
    const opened = await readSchematic(file);
    if (!opened.ok) throw new Error(opened.message);
    const folder = join(dirname(file), 'photos');
    const photos: SavedPhoto[] = [];
    const warnings: string[] = [];
    const stat = await lstat(folder).catch(e => {
      if (e.code !== 'ENOENT') throw e;
      return undefined;
    });
    if (stat) {
      if (!stat.isDirectory()) throw new Error('Expected a photos folder inside this Build.');
      for (const leaf of (await readdir(folder)).sort()) {
        if (!leaf.endsWith('.json')) continue;
        const name = leaf.slice(0, -5);
        try {
          checkName(name);
          const path = join(folder, leaf);
          const info = await lstat(path);
          if (!info.isFile() || info.size > 65536) throw new Error('Unexpected photo file.');
          const data = JSON.parse(await readFile(path, 'utf8'));
          if (data.version !== 1) throw new Error('Unsupported photo format.');
          photos.push({ name, settings: checkedPhoto(data.settings) });
        } catch (e) {
          warnings.push(leaf + ' — ' + (e as Error).message);
        }
      }
    }
    return { bytes: opened.bytes, name: opened.name, photos, warnings };
  }

  async save(ref: StudioRef, photo: SavedPhoto, replace: boolean): Promise<void> {
    checkName(photo.name);
    const data = JSON.stringify({ version: 1, settings: checkedPhoto(photo.settings) }, null, 2) + '\n';
    const folder = await directory(dirname(await this.source(ref)), 'photos');
    const path = join(folder, photo.name + '.json');
    if (!replace) return writeFile(path, data, { flag: 'wx' });
    const temp = join(folder, randomUUID() + '.tmp');
    await writeFile(temp, data, { flag: 'wx' });
    try { await rename(temp, path); }
    catch (e) { await unlink(temp).catch(() => {}); throw e; }
  }

  async exportFolder(ref: StudioRef): Promise<string> {
    const exports = await directory(dirname(await this.source(ref)), 'exports');
    return directory(exports, 'v' + String(ref.number).padStart(3, '0'));
  }

  async export(ref: StudioRef, output: PhotoExport, png: Uint8Array): Promise<string> {
    const first = photoFileName(ref, output);
    if (!(png instanceof Uint8Array) || png.length > 32 * 1024 * 1024 ||
        ![137,80,78,71,13,10,26,10].every((byte,i) => png[i] === byte)) throw new Error('Expected a PNG image.');
    const folder = await this.exportFolder(ref);
    for (let n = 1; ; n++) {
      const path = join(folder, n === 1 ? first : photoFileName(ref, output, n));
      try { await writeFile(path, png, { flag: 'wx' }); return path; }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
    }
  }
}
