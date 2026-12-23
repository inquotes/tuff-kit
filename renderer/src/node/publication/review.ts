import { lstat, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { directory, hash, readJson, writeJson } from './files.ts';
import { localFile, records, validateContent, validateDirectory, verifiedFile, type Manifest } from './format.ts';
import { readGallery } from './gallery.ts';
import { checkWriting, guidance, initialWriting, type Writing } from './guidance.ts';
import { readIllustrations } from './illustrations.ts';
import { prepareMaterials, validateMaterialOptions, type MaterialOptions } from './materials/index.ts';
import { openSource, readDraft, type ReleaseSource } from './source.ts';

interface Approval {
  token: string;
  manifest: Manifest;
  evidence: string;
  materials: string;
}

const digest = (value: unknown) => hash(JSON.stringify(value));

function changes(previous: Approval | undefined, next: Approval) {
  if (!previous) return ['First review of this Build.'];
  const old = previous.manifest;
  const current = next.manifest;
  const result: string[] = [];
  if (old.schematic.sha256 !== current.schematic.sha256)
    result.push('New geometry. Recheck dimensions, photos, cutaways, markers, quantities, placement, operation, credits and claims.');
  for (const id of new Set([...Object.keys(old.assets), ...Object.keys(current.assets)])) {
    if (digest(old.assets[id] ?? null) !== digest(current.assets[id] ?? null))
      result.push(id + ' changed. Check framing, alt text, captions, marker targets and every reference.');
  }
  if (digest(old.gallery) !== digest(current.gallery)) result.push('Recheck cover and photo order.');
  if (previous.evidence !== next.evidence) result.push('Evidence changed. Recheck linked claims, setup, caveats and verification.');
  if (previous.materials !== next.materials) result.push('Recheck quantities, recipes, assumptions and setup instructions.');
  if (previous.token !== next.token && !result.length) result.push('Content or sources changed. Review the updated page.');
  return result;
}

export async function inputs(source: ReleaseSource) {
  const folder = join(source.dir, 'release');
  const writing = await readJson<Writing>(join(folder, 'writing.json')) ?? initialWriting(source);
  checkWriting(writing);
  const options = await readJson<MaterialOptions>(join(folder, 'materials.json')) ?? {};
  return {writing, options, editToken:digest([source.draft, writing, options])};
}

/** Only replace the section the editor actually changed. Never merge a stale form over agent work. */
export async function correct(source: ReleaseSource, token: string, field: 'writing'|'materials', value: unknown) {
  if ((await inputs(source)).editToken !== token) throw Error('Draft changed. Reopen before saving.');
  if (field !== 'writing' && field !== 'materials') throw Error('Invalid draft section.');
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Expected a JSON object.');
  if (field === 'writing') checkWriting(value);
  else validateMaterialOptions(value);
  await writeJson(join(source.dir,'release',field + '.json'), value);
}

type Preview = (file: string, bytes: Buffer) => void;

async function assemble(dir: string, preview?: Preview, libraryPreview?: Preview) {
  const source = await openSource(dir);
  const {draft} = source;
  const folder = join(dir, 'release');
  const history = await readJson<Approval[]>(join(folder,'approvals.json')) ?? [];
  const prior = history.at(-1);
  const {writing,options} = await inputs(source);
  const copy = guidance(writing, source.sha256);
  const photos = await readGallery(source);
  const used = new Set(copy.page.explore?.map(feature => feature.asset));
  if (copy.page.usage?.illustration) used.add(copy.page.usage.illustration.asset);
  for (const id of photos.gallery.photos) used.delete(id);
  const art = await readIllustrations(source,used);
  const materials = await prepareMaterials(source, options, prior?.manifest.items);
  const errors = [...copy.errors, ...photos.errors, ...art.errors, ...materials.errors];
  const warnings = [...source.warnings, ...photos.warnings, ...art.warnings, ...materials.warnings];
  for (const id of Object.keys(art.assets)) if (Object.hasOwn(photos.assets,id)) errors.push('Duplicate asset ID ' + id);
  const files: Record<string,string> = {
    [draft.schematic.file]:source.file, ...photos.files,
  };
  // Keep the local image library available to the editor. Only referenced
  // illustrations belong in the approval fingerprint and exported directory.
  const assets = {...photos.assets};
  for (const [id,asset] of Object.entries(art.assets)) {
    if (!used.has(id)) {
      if (libraryPreview) {
        const bytes = await verifiedFile(dir,art.files[asset.file]!,asset).catch(() => undefined);
        if (bytes) libraryPreview(asset.file,bytes);
      }
      continue;
    }
    assets[id] = asset;
    files[asset.file] = art.files[asset.file]!;
  }
  Object.assign(files,materials.files);
  const manifest: Manifest = {
    ...copy.page, format:1, id:draft.id, revision:prior?.manifest.revision ?? 1,
    schematic:draft.schematic, assets, gallery:photos.gallery, items:materials.items,
  };
  for (const previous of history) {
    const old = previous.manifest;
    if (old.id !== manifest.id) errors.push('The permanent Build ID changed.');
    if (old.schematic.version === source.version && old.schematic.sha256 !== source.sha256)
      errors.push('This Version was approved with different bytes. Choose a new Version.');
  }
  try {
    validateContent(manifest);
  } catch (error) {
    errors.push((error as Error).message);
  }
  for (const record of records(manifest)) {
    try {
      const bytes = await verifiedFile(dir, files[record.file]!, record);
      if (record.file.endsWith('.png')) preview?.(record.file,bytes);
    } catch (error) {
      errors.push(record.file + ' — ' + (error as Error).message);
    }
  }
  if (manifest.usage?.verification && manifest.usage.verification.inGame !== 'tested')
    warnings.push('Gameplay checks are incomplete. Review the evidence and visible caveats.');
  const sources = new Map<string,string>();
  for (const {file} of writing.evidence.claims) {
    if (!file || sources.has(file)) continue;
    try {
      if (file.includes(':') || file.split(/[\\/]/).some(part => !part || part === '..' || part === '.'))
        throw Error('Use a Build-relative evidence file.');
      sources.set(file,hash(await localFile(dir,join(dir,file))));
    } catch (e) {
      errors.push('Check evidence ' + file + ' — ' + (e as Error).message);
    }
  }
  const evidence = digest([writing.evidence, draft.notesHash, [...sources]]);
  const materialHash = digest([options, materials.items]);
  const origins = Object.entries(files).map(([name,path]) => [name,relative(dir,path).split(sep).join('/')]);
  const fingerprint = () => digest([manifest, evidence, materialHash, draft.clientHash, warnings, origins]);
  if (prior && fingerprint() !== prior.token) manifest.revision++;
  draft.revision = manifest.revision;
  const editToken = digest([draft, writing, options]);
  const snapshot: Approval = {token:fingerprint(), manifest, evidence, materials:materialHash};
  const checks = [
    'Identity, Java compatibility, measurements, authors and independent Build references are accurate.',
    'The gallery, framing, descriptions, markers and captions match this Version.',
    'Quantities, setup items, substitutions and Raw Ingredients are practical.',
    ...(manifest.archetypes.includes('architectural') ? ['The images show what makes this Build worth exploring.'] : []),
    ...(manifest.archetypes.includes('technical') ? ['Players can tell what to do, what to expect and which limitations matter. Claims match the evidence.'] : []),
    ...warnings,
  ];
  const result = {
    manifest, illustrations:art.assets, writing, options, editToken, raw:materials.raw, report:materials.report, sources:Object.fromEntries(sources),
    token:snapshot.token, approved:prior?.token === snapshot.token && !errors.length,
    changes:changes(prior,snapshot), errors, materialErrors:materials.errors, galleryErrors:photos.errors,
    warnings, checks, suggestions:copy.suggestions,
  };
  return {result, history, snapshot, files, draft};
}

export async function review(dir: string, preview?: Preview, libraryPreview?: Preview) {
  const {result,draft} = await assemble(dir,preview,libraryPreview);
  const current = await readDraft(dir);
  if (!current || current.number !== draft.number || current.clientHash !== draft.clientHash)
    throw Error('Selection changed during review. Reopen the Release.');
  if (current.revision !== draft.revision || current.notesHash !== draft.notesHash)
    await writeJson(join(dir,'release','draft.json'), draft);
  return result;
}

export type Review = Awaited<ReturnType<typeof review>>;

export async function approve(dir: string, token: string, checked: string[]) {
  const {result, history, snapshot} = await assemble(dir);
  if (result.errors.length || token !== result.token || digest(checked) !== digest(result.checks))
    throw Error('Review the current Release, resolve errors and confirm every editorial check and warning.');
  if (!result.approved) await writeJson(join(dir,'release','approvals.json'), [...history, snapshot]);
}

/** Never overwrite a good revision. Rename a validated sibling into place as the final operation. */
export async function exportRelease(dir: string): Promise<string> {
  const {result,files} = await assemble(dir);
  if (!result.approved) throw Error('The current Release needs approval. ' + result.errors.join(' '));
  const {manifest} = result;
  const base = await directory(join(dir,'release','bundles'));
  const target = join(base,'r' + manifest.revision);
  if (await lstat(target).catch(e => { if (e.code !== 'ENOENT') throw e; })) {
    await validateDirectory(target,manifest);
    return target;
  }
  const stage = await mkdtemp(join(base,'.prepare-'));
  try {
    await writeJson(join(stage,'release.json'), manifest);
    for (const record of records(manifest)) {
      const bytes = await verifiedFile(dir, files[record.file]!, record);
      await writeFile(join(stage,record.file), bytes, {flag:'wx'});
    }
    await validateDirectory(stage,manifest);
    await rename(stage,target);
    return target;
  } finally {
    await rm(stage, {recursive:true,force:true});
  }
}
