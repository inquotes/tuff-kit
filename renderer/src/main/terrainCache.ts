import { mkdir, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const limit = 32;
const maxBytes = 2 * 1024 * 1024;
const valid = /^[a-f0-9]{64}$/;
const slot = /^[a-z0-9-]{1,96}$/;

/** Only the renderer's generated scenery goes here. Never prune user landscape files. */
export async function terrainCache(dir: string, id: string, entry?: { key: string; bytes: Uint8Array }) {
  if (!valid.test(id)) throw new Error('Invalid terrain cache ID.');
  await mkdir(dir, { recursive: true });
  if (entry) {
    if (!slot.test(entry.key) || !(entry.bytes instanceof Uint8Array) || entry.bytes.length > maxBytes) return [];
    await writeFile(join(dir, id + '_' + entry.key), entry.bytes);
  }
  const files = (await readdir(dir)).filter(s => valid.test(s.slice(0,64)) && s[64] === '_' && slot.test(s.slice(65)));
  if (entry) {
    if (files.length > limit) {
      const ages = await Promise.all(files.map(async file => ({ file, time: (await stat(join(dir, file))).mtimeMs })));
      const oldest = ages.sort((a,b) => b.time - a.time).slice(limit);
      await Promise.all(oldest.map(({ file }) => unlink(join(dir, file))));
    }
    return [];
  }
  const entries = [];
  for (const file of files.filter(f => f.startsWith(id)).slice(0, limit)) {
    const path = join(dir, file);
    if ((await stat(path)).size <= maxBytes) entries.push({ key: file.slice(65), bytes: new Uint8Array(await readFile(path)) });
  }
  return entries;
}
