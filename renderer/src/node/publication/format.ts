import { lstat, readFile, readdir } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import Ajv from 'ajv';
import { decode } from 'fast-png';
import schema from './release.schema.json' with { type: 'json' };
import { hash, readJson } from './files.ts';
import { rawIngredients, type Item } from './materials/index.ts';
import type { Page } from './guidance.ts';
import type { Asset, Draft, FileRecord } from './source.ts';

export interface Manifest extends Page {
  format: 1;
  id: string;
  revision: number;
  schematic: Draft['schematic'];
  assets: Record<string, Asset>;
  gallery: {landscape:string; photos:string[]};
  items: Record<string, Item>;
}

// Snapshot of tuff-web/packages/release. Kit produces only PNGs, so decoding
// needs neither a native image dependency nor access to the Web checkout.
const conforms = new Ajv({allErrors:true}).compile<Manifest>(schema);

export function validateContent(data: Manifest): void {
  if (!conforms(data)) throw Error(conforms.errors!.map(e => (e.instancePath || 'Release') + ' ' + e.message).join('\n'));
  if (/(?:^|["\s])(?:[a-z]:[\\/]|file:\/\/|~\/|\/(?:home|users|mnt|tmp|var)\/|\\\\|(?:\.{1,2}\/)*(?:scratch|refs|builds)\/)/i.test(JSON.stringify(data)))
    throw Error('Remove private paths from player text, names and descriptions.');
  const { schematic, assets, gallery, explore, usage, items, credits, incorporates = [] } = data;
  if (schematic.blocks > schematic.width * schematic.height * schematic.depth)
    throw Error('More occupied positions than fit in the dimensions.');
  const used = new Set<string>();
  function use(id: string, field: string, photo = false) {
    if (!Object.hasOwn(assets, id)) throw Error(field + ' references missing asset ' + id);
    if (photo && assets[id]!.kind !== 'photo') throw Error(id + ' must be a photo.');
    used.add(id);
  }
  for (const id of gallery.photos) use(id, 'Gallery', true);
  for (const feature of explore ?? []) use(feature.asset, feature.name);
  if (usage?.illustration) use(usage.illustration.asset, 'Usage');
  for (const id of Object.keys(assets)) if (!used.has(id)) throw Error('Unused asset ' + id);
  const seen = new Set([data.id]);
  for (const { id } of incorporates) {
    if (seen.has(id)) throw Error('Duplicate or self incorporation ' + id);
    seen.add(id);
  }
  for (const { creator, url } of credits) {
    if (url && !URL.canParse(url)) throw Error('Invalid source URL for ' + creator);
  }
  rawIngredients(items);
  const names = records(data).map(r => r.file);
  if (new Set(names).size !== names.length) throw Error('Duplicate Release filename.');
}

export function records(data: Manifest): FileRecord[] {
  return [data.schematic, ...Object.values(data.assets),
    ...Object.values(data.items).flatMap(item => item.display ? [item.display.icon] : [])];
}

export async function localFile(root: string, path: string): Promise<Buffer> {
  const local = relative(root, path);
  if (isAbsolute(local) || local.startsWith('..') || !local) throw Error('File outside the Build: ' + path);
  let cursor = root;
  for (const part of local.split(sep)) {
    cursor = join(cursor, part);
    const info = await lstat(cursor);
    if (info.isSymbolicLink() || (cursor === join(root, local) && !info.isFile()))
      throw Error('Expected a regular file without links: ' + path);
  }
  return readFile(path);
}

export async function verifiedFile(root: string, path: string, record: FileRecord): Promise<Buffer> {
  const bytes = await localFile(root,path);
  if (bytes.length !== record.bytes || hash(bytes) !== record.sha256) throw Error('File changed: ' + record.file);
  if (!record.file.endsWith('.litematic')) {
    if (!record.file.endsWith('.png')) throw Error('Expected a PNG: ' + record.file);
    decode(bytes, {checkCrc:true});
  }
  return bytes;
}

export async function validateDirectory(root: string, expected: Manifest) {
  if (!(await lstat(root)).isDirectory()) throw Error('Expected a regular Release folder.');
  const manifest = await readJson<Manifest>(join(root,'release.json'));
  if (!manifest || JSON.stringify(manifest) !== JSON.stringify(expected)) throw Error('Manifest differs from approval.');
  validateContent(manifest);
  if ((await readdir(root)).length !== records(manifest).length + 1) throw Error('Unexpected Release inventory.');
  for (const record of records(manifest)) await verifiedFile(root, join(root,record.file), record);
}
