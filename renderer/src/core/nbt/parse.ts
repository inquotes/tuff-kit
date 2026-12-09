import { gunzipSync, unzlibSync } from 'fflate';
import type { NbtCompound, NbtValue } from '../types.ts';
import { decodeModifiedUtf8 } from './mutf8.ts';

export const TAG_END = 0;
export const TAG_BYTE = 1;
export const TAG_SHORT = 2;
export const TAG_INT = 3;
export const TAG_LONG = 4;
export const TAG_FLOAT = 5;
export const TAG_DOUBLE = 6;
export const TAG_BYTE_ARRAY = 7;
export const TAG_STRING = 8;
export const TAG_LIST = 9;
export const TAG_COMPOUND = 10;
export const TAG_INT_ARRAY = 11;
export const TAG_LONG_ARRAY = 12;

/** Same limit as Minecraft's NbtAccounter; also keeps corrupt input from overflowing the stack. */
const MAX_DEPTH = 512;

export class NbtError extends Error {
  override name = 'NbtError';
}

/** Thrown inside the reader; turned into an `NbtError` carrying the tag path. */
class ReadFailure {
  readonly path: string[] = [];
  readonly reason: string;
  constructor(reason: string) {
    this.reason = reason;
  }
}

/** True on little-endian hosts: element `2i` of a Uint32Array over a BigInt64Array is the low half of long `i`. */
export const LITTLE_ENDIAN_HOST = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/**
 * Plain objects iterate integer-like keys ("0", "12") first in numeric order, not in
 * insertion order. For compounds that have such keys the file order is kept here;
 * read it back with `compoundKeys`.
 */
const keyOrder = new WeakMap<NbtCompound, readonly string[]>();
const ARRAY_INDEX_KEY = /^(?:0|[1-9]\d{0,9})$/;

/** The keys of a parsed compound in file order (`Object.keys` reorders integer-like keys). */
export function compoundKeys(compound: NbtCompound): readonly string[] {
  return keyOrder.get(compound) ?? Object.keys(compound);
}

/**
 * Parses a complete NBT document whose root is a named compound, as found in
 * `.litematic`, `.nbt` and `level.dat` files. Input may be gzip- or zlib-compressed
 * or raw. Trailing bytes after the root compound are ignored.
 */
export function parseNbt(bytes: Uint8Array): { name: string; value: NbtCompound } {
  const data = decompress(bytes);
  const reader = new Reader(data);
  try {
    const type = reader.u8();
    if (type !== TAG_COMPOUND) {
      throw new ReadFailure(`root tag must be a compound (type 10), found type ${type}`);
    }
    const name = reader.string();
    const value = reader.compound(0);
    return { name, value };
  } catch (e) {
    if (e instanceof ReadFailure) {
      const where = e.path.length > 0 ? ` at ${e.path.reverse().join('')}` : '';
      throw new NbtError(`Invalid NBT: ${e.reason}${where}`);
    }
    throw e;
  }
}

/** Gunzips or unzlibs `bytes` when they are compressed; returns raw NBT as is. */
export function decompress(bytes: Uint8Array): Uint8Array {
  if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    try {
      return gunzipSync(bytes);
    } catch (e) {
      throw new NbtError(`Invalid NBT: corrupt or truncated gzip data (${(e as Error).message})`);
    }
  }
  // zlib header: CM = 8 and the header checksum holds. A raw NBT document starts
  // with 0x0a, so this can't misfire on uncompressed input.
  if (bytes.length >= 2 && (bytes[0]! & 0x0f) === 8 && ((bytes[0]! << 8) | bytes[1]!) % 31 === 0) {
    try {
      return unzlibSync(bytes);
    } catch (e) {
      throw new NbtError(`Invalid NBT: corrupt or truncated zlib data (${(e as Error).message})`);
    }
  }
  if (bytes.length === 0) throw new NbtError('Invalid NBT: input is empty');
  return bytes;
}

class Reader {
  private pos = 0;
  private readonly view: DataView;
  private readonly bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  private need(n: number, what: string): void {
    if (this.pos + n > this.bytes.length) {
      throw new ReadFailure(
        `truncated input: ${what} needs ${n} bytes at offset ${this.pos}, but only ${this.bytes.length - this.pos} remain`,
      );
    }
  }

  u8(): number {
    this.need(1, 'tag type');
    return this.bytes[this.pos++]!;
  }

  private length(what: string): number {
    this.need(4, `${what} length`);
    const n = this.view.getInt32(this.pos);
    if (n < 0) throw new ReadFailure(`negative ${what} length ${n} at offset ${this.pos}`);
    this.pos += 4;
    return n;
  }

  string(): string {
    this.need(2, 'string length');
    const n = this.view.getUint16(this.pos);
    this.pos += 2;
    this.need(n, 'string');
    const s = decodeModifiedUtf8(this.bytes, this.pos, this.pos + n);
    if (s === undefined) throw new ReadFailure(`malformed modified UTF-8 string at offset ${this.pos}`);
    this.pos += n;
    return s;
  }

  compound(depth: number): NbtCompound {
    if (depth >= MAX_DEPTH) throw new ReadFailure(`nesting deeper than ${MAX_DEPTH}`);
    const out: NbtCompound = {};
    const keys: string[] = [];
    let hasIndexKey = false;
    for (;;) {
      const type = this.u8();
      if (type === TAG_END) break;
      const key = this.string();
      let value: NbtValue;
      try {
        value = this.payload(type, depth + 1);
      } catch (e) {
        if (e instanceof ReadFailure) e.path.push(depth === 0 ? key : `.${key}`);
        throw e;
      }
      if (key === '__proto__') Object.defineProperty(out, key, { value, enumerable: true, writable: true, configurable: true });
      else out[key] = value;
      keys.push(key);
      hasIndexKey ||= ARRAY_INDEX_KEY.test(key);
    }
    // Only compounds with integer-like keys need their order recorded.
    if (hasIndexKey) keyOrder.set(out, [...new Set(keys)]);
    return out;
  }

  private payload(type: number, depth: number): NbtValue {
    switch (type) {
      case TAG_BYTE:
        this.need(1, 'byte');
        return this.view.getInt8(this.pos++);
      case TAG_SHORT: {
        this.need(2, 'short');
        const v = this.view.getInt16(this.pos);
        this.pos += 2;
        return v;
      }
      case TAG_INT: {
        this.need(4, 'int');
        const v = this.view.getInt32(this.pos);
        this.pos += 4;
        return v;
      }
      case TAG_LONG: {
        this.need(8, 'long');
        const v = this.view.getBigInt64(this.pos);
        this.pos += 8;
        return v;
      }
      case TAG_FLOAT: {
        this.need(4, 'float');
        const v = this.view.getFloat32(this.pos);
        this.pos += 4;
        return v;
      }
      case TAG_DOUBLE: {
        this.need(8, 'double');
        const v = this.view.getFloat64(this.pos);
        this.pos += 8;
        return v;
      }
      case TAG_BYTE_ARRAY: {
        const n = this.length('byte array');
        this.need(n, 'byte array');
        const out = new Int8Array(n);
        out.set(new Int8Array(this.bytes.buffer, this.bytes.byteOffset + this.pos, n));
        this.pos += n;
        return out;
      }
      case TAG_STRING:
        return this.string();
      case TAG_LIST:
        return this.list(depth);
      case TAG_COMPOUND:
        return this.compound(depth);
      case TAG_INT_ARRAY: {
        const n = this.length('int array');
        this.need(n * 4, 'int array');
        const out = new Int32Array(n);
        for (let i = 0; i < n; i++) out[i] = this.view.getInt32(this.pos + i * 4);
        this.pos += n * 4;
        return out;
      }
      case TAG_LONG_ARRAY:
        return this.longArray();
      default:
        throw new ReadFailure(`unknown tag type ${type} at offset ${this.pos - 1}`);
    }
  }

  private list(depth: number): NbtValue[] {
    if (depth >= MAX_DEPTH) throw new ReadFailure(`nesting deeper than ${MAX_DEPTH}`);
    this.need(1, 'list element type');
    const type = this.bytes[this.pos++]!;
    const n = this.length('list');
    if (type === TAG_END && n > 0) throw new ReadFailure(`list of ${n} elements has element type END`);
    // Each element takes at least one byte (except END), so a bogus huge length fails fast.
    if (n > this.bytes.length - this.pos) this.need(n, 'list');
    const out: NbtValue[] = new Array<NbtValue>(n);
    for (let i = 0; i < n; i++) {
      try {
        out[i] = this.payload(type, depth + 1);
      } catch (e) {
        if (e instanceof ReadFailure) e.path.push(`[${i}]`);
        throw e;
      }
    }
    return out;
  }

  /** Longs are stored big-endian; the result uses the host's byte order, as typed arrays do. */
  private longArray(): BigInt64Array {
    const n = this.length('long array');
    this.need(n * 8, 'long array');
    const words = new Uint32Array(n * 2);
    const hi = LITTLE_ENDIAN_HOST ? 1 : 0;
    const lo = 1 - hi;
    for (let i = 0, p = this.pos; i < n; i++, p += 8) {
      words[i * 2 + hi] = this.view.getUint32(p);
      words[i * 2 + lo] = this.view.getUint32(p + 4);
    }
    this.pos += n * 8;
    return new BigInt64Array(words.buffer);
  }
}
