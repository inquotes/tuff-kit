import { lstat, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { encode } from 'fast-png';
import { decodePng } from '../../core/atlas/png.ts';
import { cutaway, type Cutaway } from '../../core/pick/cutaway.ts';
import { builtInView } from '../../scene/view.ts';
import { parseViewFile } from '../../scene/viewFile.ts';
import { directory, hash, readJson, writeJson } from './files.ts';
import type { Asset, ReleaseSource } from './source.ts';

type Source = Pick<ReleaseSource, 'dir' | 'version' | 'sha256' | 'volume'> & { draft: { clientHash: string } };
interface Plan {
  subject: string;
  alt: string;
  selection: Cutaway;
  view: string | object;
  size: [number, number];
  crop: 'tight' | [number, number, number, number];
}
interface Plans { version: string; sha256: string; illustrations: Record<string, Plan> }
interface RenderRecord { inputs: string; sha256: string; changed: boolean }

function cropImage(plan: Plan, png: Uint8Array) {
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
async function load(source: Source) {
  const dir = await directory(folder(source));
  const plans = await readJson<Plans>(join(dir, 'plans.json'));
  if (plans && (plans.version !== source.version || plans.sha256 !== source.sha256)) {
    throw Error('Recheck illustration plans for ' + source.version + ' and regenerate with the pinned digest.');
  }
  return plans;
}

function target(source: Source, id: string, plan: Plan) {
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(id)) throw Error('Invalid illustration ID.');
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

export async function renderIllustrations(source: Source, render: (plan: Plan) => Promise<Uint8Array>, only?: string) {
  const plans = await load(source);
  if (!plans || !Object.keys(plans.illustrations).length) throw Error('Save selections in release/illustrations/plans.json first.');
  if (only && !Object.hasOwn(plans.illustrations, only)) throw Error('Unknown illustration: ' + only);
  for (const [id, plan] of Object.entries(plans.illustrations)) {
    if (only && id !== only) continue;
    const { path, record, inputs } = target(source, id, plan);
    const prior = await readJson<RenderRecord>(record);
    const png = cropImage(plan, await render(plan));
    const sha256 = hash(png);
    const changed = !!prior && (prior.changed || prior.inputs !== inputs || prior.sha256 !== sha256);
    const temp = join(folder(source), randomUUID() + '.tmp');
    try {
      await writeFile(temp, png, { flag: 'wx' });
      await rename(temp, path);
      await writeJson(record, { inputs, sha256, changed });
    } finally {
      await rm(temp, { force: true });
    }
  }
}

export async function readIllustrations(source: Source) {
  const assets: Record<string, Asset> = {}, files: Record<string, string> = {};
  const errors: string[] = [], warnings: string[] = [];
  const plans = await load(source).catch((e: Error) => {
    errors.push(e.message);
    return undefined;
  });
  for (const [id, plan] of Object.entries(plans?.illustrations ?? {})) {
    try {
      const { path, file, record, inputs } = target(source, id, plan);
      const saved = await readJson<RenderRecord>(record);
      if (!saved || saved.inputs !== inputs) throw Error('Missing or stale illustration. Regenerate before review.');
      if (!(await lstat(path)).isFile()) throw Error('Expected a regular illustration file.');
      const png = await readFile(path);
      if (hash(png) !== saved.sha256) throw Error('Illustration changed. Regenerate from the saved plan.');
      if (saved.changed) warnings.push(id + ' changed. Recheck markers, captions and alt text on the final crop.');
      assets[id] = { kind: 'illustration', alt: plan.alt, file, bytes: png.length, sha256: saved.sha256 };
      files[file] = path;
    } catch (error) {
      errors.push(id + ' — ' + (error as Error).message);
    }
  }
  return { assets, files, errors, warnings };
}
