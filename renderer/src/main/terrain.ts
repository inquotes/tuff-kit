import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { photoNameProblem } from '../core/photo.ts';

export interface TerrainFile { name: string; bytes: Uint8Array }

export function listTerrain(workspace: string): string[] {
  const dir = join(workspace, 'landscapes');
  if (!lstatSync(dir, { throwIfNoEntry: false })) return [];
  if (!lstatSync(dir).isDirectory()) throw new Error('Expected a landscapes folder without links.');
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const name = entry.name.slice(0, -10);
    return entry.isFile() && entry.name.endsWith('.litematic') && !photoNameProblem(name) ? [name] : [];
  }).sort();
}

export function readTerrain(workspace: string, name: string): TerrainFile {
  if (!listTerrain(workspace).includes(name)) throw new Error('Missing landscape ' + name);
  const path = join(workspace, 'landscapes', name + '.litematic');
  if (lstatSync(path).size > 64 * 1024 * 1024) throw new Error('Landscape exceeds 64 MiB.');
  return { name, bytes: new Uint8Array(readFileSync(path)) };
}
