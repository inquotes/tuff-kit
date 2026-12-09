/**
 * Making a Build from a Brief and changing its Brief later, with the reference pictures the user
 * picked copied into the Build's `refs/` folder; reading a Version's notes and a reference picture.
 * Formats are in src/core/workspace; the plain reads and writes are in ./index.ts.
 */
import { copyFile, mkdir, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  LAYOUT, nameProblem, referenceProblem, serializeBrief, versionFileName, WorkspaceFileError, type Brief, type BriefSize,
} from '../../core/workspace/index.ts';
import { buildDir, writeBrief } from './index.ts';

/** A Brief as the app's form gives it: the Brief's fields, plus pictures to copy in. */
export interface BriefDraft {
  readonly name: string;
  readonly palette: string;
  readonly size: BriefSize;
  readonly style: string;
  readonly body: string;
  /** References to keep, as the Brief writes them (`refs/front.png`). */
  readonly references: readonly string[];
  /** Pictures to copy into `refs/` and add after `references`: absolute paths the user picked. */
  readonly addPictures?: readonly string[];
}

export type BuildChangeReason = 'exists' | 'missing' | 'invalid';

/** Why a Build couldn't be made or its Brief changed; nothing was written. */
export class BuildChangeError extends Error {
  override name = 'BuildChangeError';
  readonly reason: BuildChangeReason;
  constructor(reason: BuildChangeReason, message: string) {
    super(message);
    this.reason = reason;
  }
}

/** File types a reference picture may have, with the media type the window shows it as. */
export const PICTURE_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

const MAX_PICTURE_BYTES = 64 * 1024 * 1024;
const MAX_STEM = 60;

/**
 * A file name for a picture in `refs/`: its own name made safe (`Front View (1).PNG` →
 * `Front-View-1.png`), numbered when `taken` (lowercase names already used) has it.
 */
export function referenceFileName(sourceName: string, taken: ReadonlySet<string>): string {
  const base = sourceName.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  const ext = dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
  const stem =
    (dot > 0 ? base.slice(0, dot) : base)
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/^[-._]+|[-._]+$/g, '')
      .slice(0, MAX_STEM)
      .replace(/[-._]+$/, '') || 'picture';
  const named = (n: number) => `${n === 1 ? stem : `${stem}-${n}`}${ext === '' ? '' : `.${ext}`}`;
  let n = 1;
  while (taken.has(named(n).toLowerCase())) n++;
  return named(n);
}

/** Why `file` can't be a reference picture, or undefined. Only the name is looked at. */
export function pictureProblem(file: string): string | undefined {
  const ext = path.extname(file).slice(1).toLowerCase();
  if (!(ext in PICTURE_TYPES)) return `${path.basename(file)} is not a picture tuff-kit takes (${Object.keys(PICTURE_TYPES).join(', ')})`;
  return undefined;
}

/**
 * Makes a new Build: `builds/<name>/` with `refs/` (the picked pictures copied in) and
 * `brief.md`. Refuses a name already taken. Returns the Build folder and the Brief as written.
 */
export async function createBuild(workspaceDir: string, draft: BriefDraft): Promise<{ dir: string; brief: Brief }> {
  const dir = checkedBuildDir(workspaceDir, draft.name);
  const pictures = await checkPictures(draft.addPictures ?? []);
  checkDraft(draft, pictures.map((p, i) => `refs/picture-${i}${path.extname(p)}`));

  await mkdir(path.dirname(dir), { recursive: true });
  try {
    await mkdir(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw new BuildChangeError('exists', `There is already a Build named ${draft.name} (${dir})`);
    throw e;
  }
  try {
    const added = await copyPictures(dir, pictures);
    const brief = briefOf(draft, added);
    await writeBrief(workspaceDir, brief);
    return { dir, brief };
  } catch (e) {
    // Only this call made the folder, so nothing of anyone else's goes with it.
    await rm(dir, { recursive: true, force: true });
    throw e;
  }
}

/**
 * Rewrites the Brief of an existing Build, copying in any newly picked pictures. A reference
 * left out of `references` is dropped from the Brief, but its file stays in `refs/` (earlier
 * Versions' notes may mention it). The Build's name can't change: it is its folder's name.
 */
export async function updateBrief(workspaceDir: string, draft: BriefDraft): Promise<{ dir: string; brief: Brief }> {
  const dir = checkedBuildDir(workspaceDir, draft.name);
  if (!(await stat(dir).catch(() => undefined))?.isDirectory()) throw new BuildChangeError('missing', `There is no Build named ${draft.name} (${dir})`);
  const pictures = await checkPictures(draft.addPictures ?? []);
  checkDraft(draft, pictures.map((p, i) => `refs/picture-${i}${path.extname(p)}`));
  const added = await copyPictures(dir, pictures);
  const brief = briefOf(draft, added);
  await writeBrief(workspaceDir, brief);
  return { dir, brief };
}

/** The notes the Run wrote for Version `n` of the Build in `dir`, or undefined when there are none (yet). */
export async function readNotes(dir: string, n: number): Promise<string | undefined> {
  const file = path.join(dir, versionFileName(path.basename(path.resolve(dir)), n, 'notes'));
  try {
    return await readFile(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
}

/** A reference picture's bytes, by its path in the Brief (`refs/front.png`). */
export async function readReference(dir: string, reference: string): Promise<{ bytes: Uint8Array; type: string }> {
  const bad = referenceProblem(reference) ?? pictureProblem(reference);
  if (bad) throw new Error(bad);
  const file = path.join(dir, ...reference.split('/'));
  const info = await stat(file);
  if (!info.isFile() || info.size > MAX_PICTURE_BYTES) throw new Error(`${reference} is not a picture file`);
  const buffer = await readFile(file);
  return {
    bytes: new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength),
    type: PICTURE_TYPES[path.extname(file).slice(1).toLowerCase()]!,
  };
}

// ---------------------------------------------------------------------------

function checkedBuildDir(workspaceDir: string, name: string): string {
  const bad = nameProblem(name);
  if (bad) throw new BuildChangeError('invalid', `Not a valid Build name: ${bad}`);
  return buildDir(workspaceDir, name);
}

function briefOf(draft: BriefDraft, added: readonly string[]): Brief {
  const references = [...draft.references];
  for (const r of added) if (!references.includes(r)) references.push(r);
  return { name: draft.name, palette: draft.palette, size: draft.size, style: draft.style, references, body: draft.body };
}

/** Throws `invalid` when the draft (with stand-ins for the pictures still to copy) isn't a Brief. */
function checkDraft(draft: BriefDraft, standIns: readonly string[]): void {
  try {
    serializeBrief(briefOf(draft, standIns));
  } catch (e) {
    if (e instanceof WorkspaceFileError) throw new BuildChangeError('invalid', e.problem);
    throw new BuildChangeError('invalid', (e as Error).message);
  }
}

async function checkPictures(files: readonly string[]): Promise<string[]> {
  const out: string[] = [];
  for (const file of files) {
    if (typeof file !== 'string' || !path.isAbsolute(file)) throw new BuildChangeError('invalid', `A picture must be given by its absolute path, not ${JSON.stringify(file)}`);
    const bad = pictureProblem(file);
    if (bad) throw new BuildChangeError('invalid', bad);
    const info = await stat(file).catch(() => undefined);
    if (!info?.isFile()) throw new BuildChangeError('invalid', `${file} is not a file`);
    if (info.size > MAX_PICTURE_BYTES) throw new BuildChangeError('invalid', `${file} is too large for a reference picture`);
    out.push(file);
  }
  return out;
}

/**
 * Copies pictures into `<dir>/refs/` and returns their references. A picture already there
 * with the same name and bytes is not copied twice.
 */
async function copyPictures(dir: string, files: readonly string[]): Promise<string[]> {
  if (files.length === 0) return [];
  const refs = path.join(dir, LAYOUT.refs);
  await mkdir(refs, { recursive: true });
  const taken = new Set((await readdir(refs)).map((n) => n.toLowerCase()));
  const out: string[] = [];
  for (const file of files) {
    const plain = referenceFileName(path.basename(file), new Set());
    if (taken.has(plain.toLowerCase()) && (await sameBytes(file, path.join(refs, plain)))) {
      out.push(`${LAYOUT.refs}/${plain}`);
      continue;
    }
    const name = referenceFileName(path.basename(file), taken);
    const temp = path.join(refs, `.${name}.${process.pid}.tmp`);
    try {
      await copyFile(file, temp);
      await rename(temp, path.join(refs, name));
    } catch (e) {
      await rm(temp, { force: true });
      throw e;
    }
    taken.add(name.toLowerCase());
    out.push(`${LAYOUT.refs}/${name}`);
  }
  return out;
}

async function sameBytes(a: string, b: string): Promise<boolean> {
  try {
    const [x, y] = await Promise.all([readFile(a), readFile(b)]);
    return x.equals(y);
  } catch {
    return false;
  }
}
