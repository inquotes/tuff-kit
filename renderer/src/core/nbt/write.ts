/**
 * Writes NBT documents from typed values (`Tagged`). Output is deterministic: the
 * same value gives the same bytes, gzip included (no timestamp in the header).
 */
import { gzipSync } from 'fflate';
import { encodeModifiedUtf8 } from './mutf8.ts';
import {
  NbtError, TAG_BYTE, TAG_BYTE_ARRAY, TAG_COMPOUND, TAG_DOUBLE, TAG_END, TAG_FLOAT, TAG_INT, TAG_INT_ARRAY, TAG_LIST,
  TAG_LONG, TAG_LONG_ARRAY, TAG_SHORT, TAG_STRING,
} from './parse.ts';
import type { Tagged, TaggedCompound } from './tagged.ts';

export interface WriteNbtOptions {
  /** Name of the root compound; Minecraft and Litematica write ''. */
  name?: string;
  /** Gzip the document, as `.litematic`, `.nbt` and `level.dat` files are. */
  gzip?: boolean;
}

/** Same nesting limit the reader and Minecraft apply. */
const MAX_DEPTH = 512;

/**
 * Serialises a document whose root is a named compound. Throws an `NbtError` naming
 * the tag path when a value can't be written (out of range, list of mixed types,
 * string too long, nesting too deep).
 */
export function writeNbt(root: TaggedCompound, options: WriteNbtOptions = {}): Uint8Array {
  if (root.type !== TAG_COMPOUND) throw new NbtError('Cannot write NBT: the root must be a compound');
  const out = new ByteSink();
  const path: string[] = [];
  try {
    out.u8(TAG_COMPOUND);
    out.string(options.name ?? '');
    writePayload(out, root, path, 0);
  } catch (e) {
    if (e instanceof WriteFailure) {
      const where = path.length > 0 ? ` at ${path.join('')}` : '';
      throw new NbtError(`Cannot write NBT: ${e.message}${where}`);
    }
    throw e;
  }
  const bytes = out.bytes();
  return options.gzip ? gzipJava(bytes) : bytes;
}

/**
 * Gzip with the header Java's GZIPOutputStream writes (no timestamp, no file name,
 * XFL 0, OS 255), which is what Minecraft and Litematica files start with.
 */
function gzipJava(bytes: Uint8Array): Uint8Array {
  const out = gzipSync(bytes, { level: 6, mtime: 0 });
  out.set([0, 0, 0, 0], 4); // MTIME
  out[8] = 0; // XFL
  out[9] = 0xff; // OS: unknown
  return out;
}

class WriteFailure extends Error {}

function checkRange(value: number, min: number, max: number, what: string): void {
  if (!Number.isInteger(value) || value < min || value > max) throw new WriteFailure(`${what} ${value} is not an integer in ${min}..${max}`);
}

function writePayload(out: ByteSink, tag: Tagged, path: string[], depth: number): void {
  switch (tag.type) {
    case TAG_BYTE:
      checkRange(tag.value, -128, 127, 'byte');
      return out.i8(tag.value);
    case TAG_SHORT:
      checkRange(tag.value, -32768, 32767, 'short');
      return out.i16(tag.value);
    case TAG_INT:
      checkRange(tag.value, -2147483648, 2147483647, 'int');
      return out.i32(tag.value);
    case TAG_LONG:
      if (typeof tag.value !== 'bigint' || BigInt.asIntN(64, tag.value) !== tag.value) throw new WriteFailure(`long ${String(tag.value)} is not a 64-bit bigint`);
      return out.i64(tag.value);
    case TAG_FLOAT:
      if (typeof tag.value !== 'number') throw new WriteFailure('float is not a number');
      return out.f32(tag.value);
    case TAG_DOUBLE:
      if (typeof tag.value !== 'number') throw new WriteFailure('double is not a number');
      return out.f64(tag.value);
    case TAG_STRING:
      if (typeof tag.value !== 'string') throw new WriteFailure('string is not a string');
      return out.string(tag.value);
    case TAG_BYTE_ARRAY:
      out.i32(tag.value.length);
      return out.raw(new Uint8Array(tag.value.buffer, tag.value.byteOffset, tag.value.length));
    case TAG_INT_ARRAY:
      out.i32(tag.value.length);
      for (const n of tag.value) out.i32(n);
      return;
    case TAG_LONG_ARRAY:
      out.i32(tag.value.length);
      for (const n of tag.value) out.i64(n);
      return;
    case TAG_LIST: {
      if (depth >= MAX_DEPTH) throw new WriteFailure(`nesting deeper than ${MAX_DEPTH}`);
      const elementType = tag.value.length === 0 ? TAG_END : tag.elementType;
      out.u8(elementType);
      out.i32(tag.value.length);
      tag.value.forEach((e, i) => {
        path.push(`[${i}]`);
        if (e.type !== elementType) throw new WriteFailure(`list of tag type ${elementType} holds a tag of type ${e.type}`);
        writePayload(out, e, path, depth + 1);
        path.pop();
      });
      return;
    }
    case TAG_COMPOUND: {
      if (depth >= MAX_DEPTH) throw new WriteFailure(`nesting deeper than ${MAX_DEPTH}`);
      const seen = new Set<string>();
      for (const [key, value] of tag.value) {
        path.push(path.length === 0 ? key : `.${key}`);
        if (seen.has(key)) throw new WriteFailure('key appears twice in one compound');
        seen.add(key);
        out.u8(value.type);
        out.string(key);
        writePayload(out, value, path, depth + 1);
        path.pop();
      }
      out.u8(TAG_END);
      return;
    }
    default:
      throw new WriteFailure(`unknown tag type ${(tag as { type: unknown }).type}`);
  }
}

/** A growable big-endian byte buffer. */
class ByteSink {
  private buf = new Uint8Array(1 << 16);
  private view = new DataView(this.buf.buffer);
  private pos = 0;

  private reserve(n: number): void {
    if (this.pos + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.pos + n) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.pos));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }

  u8(n: number): void {
    this.reserve(1);
    this.buf[this.pos++] = n;
  }

  i8(n: number): void {
    this.reserve(1);
    this.view.setInt8(this.pos++, n);
  }

  i16(n: number): void {
    this.reserve(2);
    this.view.setInt16(this.pos, n);
    this.pos += 2;
  }

  i32(n: number): void {
    this.reserve(4);
    this.view.setInt32(this.pos, n);
    this.pos += 4;
  }

  i64(n: bigint): void {
    this.reserve(8);
    this.view.setBigInt64(this.pos, n);
    this.pos += 8;
  }

  f32(n: number): void {
    this.reserve(4);
    this.view.setFloat32(this.pos, n);
    this.pos += 4;
  }

  f64(n: number): void {
    this.reserve(8);
    this.view.setFloat64(this.pos, n);
    this.pos += 8;
  }

  raw(b: Uint8Array): void {
    this.reserve(b.length);
    this.buf.set(b, this.pos);
    this.pos += b.length;
  }

  string(s: string): void {
    const b = encodeModifiedUtf8(s);
    if (b.length > 0xffff) throw new WriteFailure(`string of ${b.length} bytes is longer than NBT allows (65535)`);
    this.reserve(2);
    this.view.setUint16(this.pos, b.length);
    this.pos += 2;
    this.raw(b);
  }

  bytes(): Uint8Array {
    return this.buf.slice(0, this.pos);
  }
}
