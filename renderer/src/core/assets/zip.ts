import { inflateSync } from 'fflate';
import type { AssetSource } from '../types.ts';

interface Entry {
  readonly method: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly localHeader: number;
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const STORED = 0;
const DEFLATED = 8;

/**
 * Reads a zip (a jar, a resource pack) held in memory. The central directory is
 * parsed once; each entry is inflated the first time it is read and then kept.
 * Directory entries are skipped. Returned arrays are shared: don't modify them.
 */
export function openZip(bytes: Uint8Array, label: string): AssetSource {
  const entries = readCentralDirectory(bytes, label);
  const cache = new Map<string, Uint8Array>();
  let sorted: string[] | undefined;

  const read = (path: string): Uint8Array | undefined => {
    const hit = cache.get(path);
    if (hit) return hit;
    const entry = entries.get(path);
    if (!entry) return undefined;
    const data = extract(bytes, entry, path, label);
    cache.set(path, data);
    return data;
  };

  return {
    label,
    has: (path) => entries.has(path),
    read,
    list(prefix) {
      sorted ??= [...entries.keys()].sort();
      const start = lowerBound(sorted, prefix);
      const out: string[] = [];
      for (let i = start; i < sorted.length; i++) {
        const name = sorted[i]!;
        if (!name.startsWith(prefix)) break;
        out.push(name);
      }
      return out;
    },
  };
}

function readCentralDirectory(bytes: Uint8Array, label: string): Map<string, Entry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEndOfCentralDirectory(view);
  if (eocd < 0) throw new Error(`${label}: not a zip file (no end of central directory)`);
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  if (count === 0xffff || offset === 0xffffffff) throw new Error(`${label}: zip64 archives are not supported`);

  const decoder = new TextDecoder();
  const entries = new Map<string, Entry>();
  for (let i = 0; i < count; i++) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== CENTRAL_SIGNATURE) {
      throw new Error(`${label}: corrupt zip central directory`);
    }
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    if (!name.endsWith('/')) {
      entries.set(name, {
        method: view.getUint16(offset + 10, true),
        compressedSize: view.getUint32(offset + 20, true),
        size: view.getUint32(offset + 24, true),
        localHeader: view.getUint32(offset + 42, true),
      });
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function findEndOfCentralDirectory(view: DataView): number {
  // The record is 22 bytes plus a comment of up to 65535 bytes, at the very end.
  const last = view.byteLength - 22;
  const first = Math.max(0, last - 0xffff);
  for (let i = last; i >= first; i--) {
    if (view.getUint32(i, true) === EOCD_SIGNATURE) return i;
  }
  return -1;
}

function extract(bytes: Uint8Array, entry: Entry, path: string, label: string): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = entry.localHeader;
  if (at + 30 > bytes.length || view.getUint32(at, true) !== LOCAL_SIGNATURE) {
    throw new Error(`${label}: corrupt zip entry ${path}`);
  }
  // Sizes in the local header may be zero (data descriptor), so the central directory's are used.
  const start = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
  const raw = bytes.subarray(start, start + entry.compressedSize);
  if (entry.method === STORED) return raw;
  if (entry.method === DEFLATED) return inflateSync(raw, { out: new Uint8Array(entry.size) });
  throw new Error(`${label}: ${path} uses unsupported zip compression method ${entry.method}`);
}

function lowerBound(sorted: readonly string[], key: string): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid]! < key) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
