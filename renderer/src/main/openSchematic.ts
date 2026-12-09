import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import type { OpenedSchematic } from '../preload/api.ts';

/** Far above any real Schematic; guards against reading a huge file by mistake. */
const MAX_BYTES = 512 * 1024 * 1024;

/** Reads a Schematic's bytes. The window parses them; main never looks inside. */
export async function readSchematic(path: string): Promise<OpenedSchematic> {
  try {
    const info = await stat(path);
    if (!info.isFile()) return { ok: false, path, message: 'Not a file' };
    if (info.size > MAX_BYTES) return { ok: false, path, message: `Too large (${info.size} bytes)` };
    const buffer = await readFile(path);
    const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    return { ok: true, path, name: basename(path), bytes };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    const message = code === 'ENOENT' ? 'File not found' : error instanceof Error ? error.message : String(error);
    return { ok: false, path, message };
  }
}
