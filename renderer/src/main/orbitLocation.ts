import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { landscapes } from '../core/photo.ts';
import { slugify } from '../core/workspace/names.ts';
import { hash } from '../node/publication/files.ts';

/** A matching gallery is a hint. An older gallery, library photo or unfinished
 * Release should never prevent an orbit from using the block-based suggestion. */
export function galleryLocation(dir: string, number: number, bytes: Uint8Array) {
  try {
    const release = join(dir, 'release');
    if (!lstatSync(release).isDirectory()) return;
    const path = join(release, 'gallery.json');
    const info = lstatSync(path);
    if (!info.isFile() || info.size > 1024 * 1024) return;
    const saved = JSON.parse(readFileSync(path, 'utf8'));
    if (saved.version !== 'v' + String(number).padStart(3, '0') || saved.schematic !== hash(bytes)) return;
    return (Object.keys(landscapes) as (keyof typeof landscapes)[]).find(k => slugify(landscapes[k]) === saved.landscape);
  } catch { return undefined; }
}
