import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { orbitFileName, type Orbit } from '../core/orbit.ts';
import { photoFileName, photoNameProblem, type PhotoExport, type SavedPhoto } from '../core/photo.ts';
import { savedSettings } from '../core/collections.ts';
import type { StudioRef, TerrainAction } from '../preload/api.ts';
import { listTerrain, readTerrain } from './terrain.ts';
import { worldTerrain } from '../node/worldTerrain.ts';
import { readLandscape, terrainBytes } from '../core/terrain.ts';
import type { WorkspaceService } from './workspaceService.ts';
import { readSchematic } from './openSchematic.ts';
import { openSource, readDraft } from '../node/publication/source.ts';
import { galleryLocation } from './orbitLocation.ts';
import { hash } from '../node/publication/files.ts';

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

/** Reserve a new copy even if Studio and the CLI finish at the same time. */
export async function writeStudioExport(first: string, bytes: Uint8Array): Promise<string> {
  const extension = extname(first);
  for (let n = 1; ; n++) {
    const path = n === 1 ? first : first.slice(0, -extension.length) + '_' + String(n).padStart(2, '0') + extension;
    try { await writeFile(path, bytes, { flag: 'wx' }); return path; }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
  }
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
          photos.push(savedSettings(name, data));
        } catch (e) {
          warnings.push(leaf + ' — ' + (e as Error).message);
        }
      }
    }
    let landscapes: string[] = [];
    try { landscapes = listTerrain(ref.workspace); }
    catch (e) { warnings.push((e as Error).message); }
    const draft = await readDraft(dirname(file));
    let gameFiles;
    if (draft?.number === ref.number) {
      const source = await openSource(dirname(file));
      const jarBytes = await readFile(source.jar);
      if (hash(jarBytes) !== source.draft.clientHash || hash(opened.bytes) !== source.sha256)
        throw Error('Release inputs changed. Reopen Studio.');
      gameFiles = {
        targetVersion: source.java, jarBytes, clientHash: source.draft.clientHash,
        jar: {path:source.jar,version:source.java,origin:'flag' as const},
      };
    }
    return { bytes: opened.bytes, name: opened.name, photos, warnings, landscapes, gameFiles,
      orbitLocation: galleryLocation(dirname(file), ref.number, opened.bytes) };
  }

  async terrain(ref: StudioRef, action: TerrainAction, pick: (kind: 'world' | 'import') => Promise<string | undefined>) {
    await this.source(ref);
    const { name } = action;
    checkName(name);
    if (action.kind === 'read') return readTerrain(ref.workspace, name);
    let bytes: Uint8Array;
    if (action.kind === 'save') {
      bytes = action.bytes;
      if (!(bytes instanceof Uint8Array) || bytes.length > 64 * 1024 * 1024) throw new Error('Invalid landscape.');
      readLandscape(bytes);
    } else {
      if (action.kind !== 'world' && action.kind !== 'import') throw new Error('Invalid import.');
      const path = await pick(action.kind);
      if (!path) return;
      await this.source(ref);
      if (action.kind === 'world') bytes = worldTerrain(path, name, action.x, action.y, action.z);
      else {
        const stat = await lstat(path);
        if (!stat.isFile() || stat.size > 64 * 1024 * 1024) throw new Error('Choose a landscape up to 64 MiB.');
        const terrain = readLandscape(await readFile(path), action.ground);
        bytes = terrainBytes(name, terrain, terrain.dataVersion);
      }
    }
    const dir = await directory(ref.workspace, 'landscapes');
    await writeFile(join(dir, name + '.litematic'), bytes, { flag: 'wx' });
    return { name, bytes };
  }

  async save(ref: StudioRef, photo: SavedPhoto, replace: boolean): Promise<void> {
    checkName(photo.name);
    const { settings, favorite, size } = savedSettings(photo.name, { ...photo, version: 1 });
    const data = JSON.stringify({ version: 1, settings, favorite, size }, null, 2) + '\n';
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
    return writeStudioExport(join(await this.exportFolder(ref), first), png);
  }

  async exportOrbit(ref: StudioRef, orbit: Orbit, mp4: Uint8Array): Promise<string> {
    const first = orbitFileName(ref, orbit);
    if (!(mp4 instanceof Uint8Array) || mp4.length > 128 * 1024 * 1024 ||
        String.fromCharCode(...mp4.subarray(4, 8)) !== 'ftyp') throw Error('Expected an MP4 video.');
    return writeStudioExport(join(await this.exportFolder(ref), first), mp4);
  }
}
