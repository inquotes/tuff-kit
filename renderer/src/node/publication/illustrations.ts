import { lstat, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { encode } from 'fast-png';
import { decodePng } from '../../core/atlas/png.ts';
import { cutaway, type Cutaway } from '../../core/pick/cutaway.ts';
import { builtInView } from '../../scene/view.ts';
import { parseViewFile } from '../../scene/viewFile.ts';
import { directory, hash, readJson, validId, writeAtomic, writeJson } from './files.ts';
import type { Asset, ReleaseSource } from './source.ts';

type Source = Pick<ReleaseSource, 'dir' | 'version' | 'sha256' | 'volume'> & { draft: { clientHash: string } };
export interface Plan {
  subject: string;
  alt: string;
  selection: Cutaway;
  view: string | object;
  size: [number, number];
  crop: 'tight' | [number, number, number, number];
}
interface Plans { version: string; sha256: string; illustrations: Record<string, Plan> }
interface RenderRecord { inputs: string; sha256: string; changed: boolean }

export function cropImage(plan: Plan, png: Uint8Array) {
  const { width, height, pixels } = decodePng(png);
  if (width !== plan.size[0] || height !== plan.size[1]) throw Error('Unexpected Render size.');
  let left = width, top = height, right = 0, bottom = 0;
  const rect = plan.crop === 'tight' ? [0, 0, width, height] as const : plan.crop;
  const [x0, y0, spanX, spanY] = rect;
  if (rect.length !== 4 || !rect.every(Number.isInteger) || x0 < 0 || y0 < 0 || spanX <= 0 || spanY <= 0 ||
      x0 + spanX > width || y0 + spanY > height) throw Error('Crop must lie inside the Render.');
  for (let y = y0; y < y0 + spanY; y++) {
    for (let x = x0; x < x0 + spanX; x++) {
      if (!pixels[(y * width + x) * 4 + 3]) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x + 1);
      bottom = Math.max(bottom, y + 1);
    }
  }
  if (!right) throw Error('Empty Render. Recheck the View and crop.');
  if (plan.crop !== 'tight') {
    left = x0;
    top = y0;
    right = x0 + spanX;
    bottom = y0 + spanY;
  }
  const w = right - left, h = bottom - top;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const start = ((top + y) * width + left) * 4;
    data.set(pixels.subarray(start, start + w * 4), y * w * 4);
  }
  return encode({ width: w, height: h, channels: 4, data });
}

const folder = (source: Source) => join(source.dir, 'release', 'illustrations');
export async function loadPlans(source: Source) {
  const dir = await directory(folder(source));
  const plans = await readJson<Plans>(join(dir, 'plans.json'));
  if (plans && (plans.version !== source.version || plans.sha256 !== source.sha256)) {
    throw Error('Recheck illustration plans for ' + source.version + ' and regenerate with the pinned digest.');
  }
  return plans;
}

function target(source: Source, id: string, plan: Plan) {
  if (!validId(id)) throw Error('Invalid illustration ID.');
  if (!plan.subject.trim() || !plan.alt.trim()) throw Error('Supply a subject and alt text.');
  if (plan.size.length !== 2 || !plan.size.every(n => Number.isInteger(n) && n >= 1 && n <= 8192)) {
    throw Error('Each Render side must be 1 to 8192 pixels.');
  }
  if (typeof plan.view === 'string') {
    if (!builtInView(plan.view)) throw Error('Unknown built-in View. Embed a saved View as JSON.');
  } else {
    const parsed = parseViewFile(JSON.stringify(plan.view), id);
    if (!parsed.ok) throw Error(parsed.message);
  }
  cutaway(source.volume, plan.selection);
  const inputs = hash(JSON.stringify([source.version, source.sha256, source.draft.clientHash,
    plan.selection, plan.view, plan.size, plan.crop]));
  const file = 'illustration-' + id + '.png';
  const path = join(folder(source), file);
  return { file, path, inputs, record: path + '.json' };
}

export type RenderPlan = (plan: Plan) => Promise<Uint8Array>;

export type StagedArt = {
  prior:Plans | undefined;
  selected:Record<string,{plan:Plan; png:Uint8Array}>;
};

/** Install only images reviewed in the proposal. Never render again on apply. */
export async function installArt(source:Source, art:StagedArt, writing:unknown, save:()=>Promise<void>) {
  const {prior,selected}=art;
  const dir=folder(source);
  const current=async()=>JSON.stringify(await loadPlans(source))===JSON.stringify(prior);
  if (!await current()) throw Error('Illustrations changed. Recheck the draft.');
  const entries=Object.entries(selected);
  if (!entries.length) return save();
  const outputs=entries.map(([id,{plan,png}])=>({...target(source,id,plan),png}));
  const plans:Plans={version:source.version,sha256:source.sha256,
    illustrations:Object.fromEntries(entries.map(([id,item])=>[id,item.plan]))};
  return install(source,plans,outputs,current,{prior,writing,save});
}

/** Render all views before installing the set. On explicit legacy upgrades
 * keep the old images and plans available for recovery. */
export async function createIllustrations(source: Source, illustrations: Record<string,Plan>, render: RenderPlan,
  check:()=>Promise<void>, upgrade?:{writing:unknown; save:()=>Promise<void>}) {
  const prior = await loadPlans(source);
  if (prior && !upgrade) return false;
  if (upgrade && (!prior || !Object.entries(prior.illustrations).every(([id,p])=>
    ['floor-plan','upper-plan'].includes(id) && p.view==='top-ortho' && !illustrations[id])))
    throw Error('Only the original overhead plans can be replaced here.');
  const outputs = [];
  for (const [id,plan] of Object.entries(illustrations)) {
    const {path,record,inputs} = target(source,id,plan);
    const png = cropImage(plan,await render(plan));
    outputs.push({path,record,png,inputs});
  }
  await check();
  const plans:Plans = {version:source.version,sha256:source.sha256,illustrations};
  await install(source,plans,outputs,async()=>JSON.stringify(await loadPlans(source))===JSON.stringify(prior),
    upgrade && {...upgrade,prior,backup:'before-interiors.json'});
  return true;
}

async function install(source:Source,plans:Plans,
  outputs:{path:string;record:string;png:Uint8Array;inputs:string}[],current:()=>Promise<boolean>,
  upgrade?:{prior:Plans|undefined; writing:unknown; save:()=>Promise<void>; backup?:string}) {
  const file=join(folder(source),'plans.json');
  const prior=upgrade?.prior;
  const added:string[]=[];
  async function create(path:string,data:string|Uint8Array) {
    await writeFile(path,data,{flag:'wx'});
    added.push(path);
  }
  try {
    for (const {path,record,png,inputs} of outputs) {
      await create(path,png);
      await create(record,JSON.stringify({inputs,sha256:hash(png),changed:false}));
    }
    if (!await current()) throw Error('Illustrations changed. Recheck the draft.');
    if (upgrade && prior) {
      const backup=upgrade.backup ?? 'before-'+Object.keys(plans.illustrations)[0]+'.json';
      await create(join(folder(source),backup),JSON.stringify({plans:prior,writing:upgrade.writing},null,2));
      await writeJson(file,plans);
    } else await create(file,JSON.stringify(plans,null,2)+'\n');
    try { await upgrade?.save(); }
    catch (error) {
      if (prior) await writeJson(file,prior);
      throw error;
    }
  } catch (error) {
    for (const path of added) await rm(path,{force:true});
    throw error;
  }
}

export async function renderIllustrations(source: Source, render: RenderPlan, only?: string) {
  const plans = await loadPlans(source);
  if (!plans || !Object.keys(plans.illustrations).length) throw Error('Save selections in release/illustrations/plans.json first.');
  if (only && !Object.hasOwn(plans.illustrations, only)) throw Error('Unknown illustration: ' + only);
  for (const [id, plan] of Object.entries(plans.illustrations)) {
    if (only && id !== only) continue;
    const { path, record, inputs } = target(source, id, plan);
    const prior = await readJson<RenderRecord>(record);
    const png = cropImage(plan, await render(plan));
    const sha256 = hash(png);
    const changed = !!prior && (prior.changed || prior.inputs !== inputs || prior.sha256 !== sha256);
    await writeAtomic(path, png);
    await writeJson(record, { inputs, sha256, changed });
  }
}

export async function readIllustrations(source: Source, used?: ReadonlySet<string>) {
  const assets: Record<string, Asset> = {}, files: Record<string, string> = {};
  const errors: string[] = [], warnings: string[] = [];
  const plans = await loadPlans(source).catch((e: Error) => {
    if (!used || used.size) errors.push(e.message);
    return undefined;
  });
  for (const [id, plan] of Object.entries(plans?.illustrations ?? {})) {
    const active = !used || used.has(id);
    try {
      const { path, file, record, inputs } = target(source, id, plan);
      const saved = await readJson<RenderRecord>(record);
      if (!saved || saved.inputs !== inputs) throw Error('Missing or stale illustration. Regenerate before review.');
      if (!(await lstat(path)).isFile()) throw Error('Expected a regular illustration file.');
      const png = await readFile(path);
      if (hash(png) !== saved.sha256) throw Error('Illustration changed. Regenerate from the saved plan.');
      if (active && saved.changed) warnings.push(id + ' changed. Recheck markers, captions and alt text on the final crop.');
      assets[id] = { kind: 'illustration', alt: plan.alt, file, bytes: png.length, sha256: saved.sha256 };
      files[file] = path;
    } catch (error) {
      if (active) errors.push(id + ' — ' + (error as Error).message);
    }
  }
  return { assets, files, errors, warnings };
}
