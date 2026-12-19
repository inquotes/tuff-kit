import { lstat, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parseLitematic } from '../../core/schematic/litematic.ts';
import { buildVolume } from '../../core/schematic/volume.ts';
import type { BlockVolume } from '../../core/types.ts';
import { versionDisplayName, versionId } from '../../core/workspace/names.ts';
import { locateClientJar } from '../gamefiles/index.ts';
import { readClientJarVersion } from '../gamefiles/version.ts';
import { readBuild } from '../workspace/index.ts';
import { readNotes } from '../workspace/builds.ts';
import { isCompleteGzipNbt } from '../workspace/schematicFile.ts';
import { directory, hash, readJson, writeJson } from './files.ts';

export interface FileRecord { file: string; bytes: number; sha256: string }
export interface Asset extends FileRecord { kind: 'photo' | 'illustration'; alt: string }
export interface Draft {
  format: 1;
  id: string;
  revision: number;
  number: number;
  jar: string;
  clientHash: string;
  dataVersion: number;
  notesHash: string;
  versions: Record<string, string>;
  schematic: FileRecord & { version: string; java: string; width: number; height: number; depth: number; blocks: number };
}

export interface ReleaseSource {
  dir: string;
  file: string;
  volume: BlockVolume;
  version: string;
  sha256: string;
  jar: string;
  java: string;
  dataVersion: number;
  draft: Draft;
  warnings: string[];
}

export async function readDraft(dir: string) {
  for (const folder of [dir, join(dir,'release')]) {
    const stat = await lstat(folder).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (stat && !stat.isDirectory()) throw Error('Expected a folder without links: ' + folder);
  }
  return readJson<Draft>(join(dir, 'release', 'draft.json'));
}

async function inspect(dir: string, number: number, java: string, path?: string, id?: string, prior?: Draft): Promise<ReleaseSource> {
  const build = await readBuild(dir);
  const label = versionId(build.name, number);
  const version = label.split('_')[1]!;
  const slug = id ?? prior?.id ?? build.name;
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(slug) || (prior && slug !== prior.id))
    throw Error('Choose a permanent Build ID starting with a lowercase letter. Existing IDs cannot change.');
  const file = build.versions.find(v => v.number === number)?.schematic;
  if (!file) throw Error(label + ' is missing. Restore the selected Schematic.');
  const bytes = await readFile(file);
  if (!await isCompleteGzipNbt(bytes)) throw Error(label + ' is incomplete. Wait or restore the file.');
  const sha256 = hash(bytes);
  if (prior?.versions[version] && prior.versions[version] !== sha256)
    throw Error(label + ' changed. Restore the original or select a new Version.');
  const schematic = parseLitematic(bytes);
  if (schematic.name !== versionDisplayName(build.name, number) || schematic.warnings.length)
    throw Error(label + ' — check the Schematic name and integrity: ' + [schematic.name, ...schematic.warnings].join(' '));
  const volume = buildVolume(schematic);
  const [width, height, depth] = volume.size;
  const blocks = volume.cells.reduce((n, state) => n + Number(state !== 0), 0);
  const notes = await readNotes(dir, number);
  const warnings = [...volume.warnings];
  if (!blocks) throw Error(label + ' has no occupied positions.');
  const facts = notes?.match(/^- Schematic: (\S+) \(sha256 ([a-f0-9]{16,64})\)/m);
  const size = notes?.match(/^- Size: (\d+ x \d+ x \d+)/m);
  const count = notes?.match(/^- Blocks: (\d+)/m);
  if ((facts && (facts[1] !== basename(file) || !sha256.startsWith(facts[2]!))) ||
      (size && size[1] !== volume.size.join(' x ')) || (count && Number(count[1]) !== blocks))
    throw Error(label + ' conflicts with its notes. Restore the matching files before continuing.');
  if (!facts || !size || !count) warnings.push(label + ' lacks complete notes. Check the original evidence before approval.');
  if (!/^\d+(\.\d+)+$/.test(java)) throw Error('Confirm the Java release, e.g. 26.3.');
  const jar = (await locateClientJar({version:java, explicitPath:path, allowDownload:false})).path;
  const {id: game, dataVersion} = await readClientJarVersion(jar);
  if (game !== java || dataVersion !== schematic.dataVersion)
    throw Error(label + ' needs data version ' + schematic.dataVersion + '. Confirm Java ' + java +
      ' and choose a matching client (found ' + game + ', data version ' + dataVersion + ').');
  const draft: Draft = {
    format:1, id:slug, revision:prior?.revision ?? 1, number, jar, clientHash:hash(await readFile(jar)),
    dataVersion, notesHash:hash(notes ?? ''), versions:{...prior?.versions, [version]:sha256},
    schematic:{file:slug + '-' + version + '.litematic', bytes:bytes.length, sha256, version, java, width, height, depth, blocks},
  };
  return {dir:build.dir, file, volume, version, sha256, jar, java, dataVersion, draft, warnings};
}

export async function pinSource(dir: string, number: number, java: string, jar?: string, id?: string): Promise<ReleaseSource> {
  const source = await inspect(dir, number, java, jar, id, await readDraft(dir));
  await directory(join(dir, 'release'));
  await writeJson(join(dir, 'release', 'draft.json'), source.draft);
  return source;
}

export async function openSource(dir: string): Promise<ReleaseSource> {
  const draft = await readDraft(dir);
  if (!draft) throw Error('Select a Version in Builds to start a Release.');
  const source = await inspect(dir, draft.number, draft.schematic.java, draft.jar, draft.id, draft);
  if (draft.format !== 1 || JSON.stringify(draft.schematic) !== JSON.stringify(source.draft.schematic) ||
      draft.clientHash !== source.draft.clientHash)
    throw Error('Pinned facts or client changed. Recheck the selected Version and confirm Java again.');
  return source;
}
