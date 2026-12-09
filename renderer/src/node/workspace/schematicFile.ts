/**
 * Whether a Version's `.litematic` has been written in full. A Run writes it while the app is
 * watching (`make-version` writes it in place, not through a rename), so a Schematic seen
 * mid-write must not be listed or opened. A `.litematic` is one gzip member around an NBT
 * compound; gzip ends with a CRC-32 and the length of the data, which `gunzip` checks, so a
 * truncated file never passes.
 */
import { readFile, stat } from 'node:fs/promises';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';

const gunzipAsync = promisify(gunzip);

/** Far above any real Schematic; a bigger file isn't one we would open anyway. */
const MAX_BYTES = 512 * 1024 * 1024;
const TAG_COMPOUND = 10;

export type SchematicFileState = 'complete' | 'incomplete' | 'missing';

/** Checks the file's bytes: a whole gzip member whose data starts with an NBT compound. */
export async function schematicFileState(file: string): Promise<SchematicFileState> {
  let bytes: Buffer;
  try {
    bytes = await readFile(file);
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'incomplete';
  }
  return (await isCompleteGzipNbt(bytes)) ? 'complete' : 'incomplete';
}

export async function isCompleteGzipNbt(bytes: Uint8Array): Promise<boolean> {
  if (bytes.length < 18 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) return false;
  try {
    const data = await gunzipAsync(bytes, { maxOutputLength: MAX_BYTES });
    return data.length > 0 && data[0] === TAG_COMPOUND;
  } catch {
    return false;
  }
}

/** A file's size and modification time: when either changes, it is a different file to check. */
export interface FileStamp {
  readonly size: number;
  readonly mtimeMs: number;
}

export function sameStamp(a: FileStamp | undefined, b: FileStamp | undefined): boolean {
  return a !== undefined && b !== undefined && a.size === b.size && a.mtimeMs === b.mtimeMs;
}

/**
 * Remembers each file's answer for as long as its size and modification time stay the same,
 * so a Workspace with many Versions is checked once, not on every read.
 */
export class SchematicChecks {
  private readonly known = new Map<string, { stamp: FileStamp; state: SchematicFileState }>();

  async state(file: string, stamp?: FileStamp): Promise<SchematicFileState> {
    const now = stamp ?? (await stampOf(file));
    if (now === undefined) {
      this.known.delete(file);
      return 'missing';
    }
    const cached = this.known.get(file);
    if (cached !== undefined && sameStamp(cached.stamp, now)) return cached.state;
    const state = await schematicFileState(file);
    // A file that changed while it was read is checked again next time.
    const after = await stampOf(file);
    if (sameStamp(after, now)) this.known.set(file, { stamp: now, state });
    else this.known.delete(file);
    return sameStamp(after, now) ? state : 'incomplete';
  }

  forget(file: string): void {
    this.known.delete(file);
  }
}

export async function stampOf(file: string): Promise<FileStamp | undefined> {
  const info = await stat(file).catch(() => undefined);
  return info?.isFile() ? { size: info.size, mtimeMs: info.mtimeMs } : undefined;
}
