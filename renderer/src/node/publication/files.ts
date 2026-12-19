import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import schema from './release.schema.json' with { type: 'json' };

const idPattern = new RegExp(schema.definitions.id.pattern);
export function validId(id: string): boolean {
  return typeof id === 'string' && idPattern.test(id);
}

export function hash(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export async function readJson<T>(file: string): Promise<T | undefined> {
  try {
    if (!(await lstat(file)).isFile()) throw Error('Expected a regular file');
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw Error(file + ' — ' + (e as Error).message);
  }
}

export async function directory(dir: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  if (!(await lstat(dir)).isDirectory()) throw Error('Expected a directory, no links allowed: ' + dir);
  return dir;
}

export async function writeJson(file: string, value: unknown): Promise<void> {
  await writeAtomic(file, JSON.stringify(value, null, 2) + '\n');
}

export async function writeAtomic(file: string, bytes: string | Uint8Array): Promise<void> {
  const temp = join(await directory(dirname(file)), randomUUID() + '.tmp');
  try {
    await writeFile(temp, bytes, {flag:'wx'});
    await rename(temp, file);
  } finally {
    await rm(temp, {force:true});
  }
}
