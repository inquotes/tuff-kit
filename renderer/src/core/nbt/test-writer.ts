/**
 * A minimal NBT writer for building test inputs. Parsed NBT drops tag types, so
 * values here carry them explicitly: `nbt.int(3)`, `nbt.list(TAG_INT, [...])`.
 * Test support only; the app never writes NBT.
 */
import { gzipSync } from 'fflate';
import { encodeModifiedUtf8 } from './mutf8';
import {
  TAG_BYTE, TAG_BYTE_ARRAY, TAG_COMPOUND, TAG_DOUBLE, TAG_END, TAG_FLOAT, TAG_INT, TAG_INT_ARRAY, TAG_LIST,
  TAG_LONG, TAG_LONG_ARRAY, TAG_SHORT, TAG_STRING,
} from './parse';

export type Tagged =
  | { type: typeof TAG_BYTE | typeof TAG_SHORT | typeof TAG_INT | typeof TAG_FLOAT | typeof TAG_DOUBLE; value: number }
  | { type: typeof TAG_LONG; value: bigint }
  | { type: typeof TAG_STRING; value: string }
  | { type: typeof TAG_BYTE_ARRAY; value: Int8Array }
  | { type: typeof TAG_INT_ARRAY; value: Int32Array }
  | { type: typeof TAG_LONG_ARRAY; value: BigInt64Array }
  | { type: typeof TAG_LIST; elementType: number; value: Tagged[] }
  | { type: typeof TAG_COMPOUND; value: [string, Tagged][] };

export const nbt = {
  byte: (value: number): Tagged => ({ type: TAG_BYTE, value }),
  short: (value: number): Tagged => ({ type: TAG_SHORT, value }),
  int: (value: number): Tagged => ({ type: TAG_INT, value }),
  long: (value: bigint): Tagged => ({ type: TAG_LONG, value }),
  float: (value: number): Tagged => ({ type: TAG_FLOAT, value }),
  double: (value: number): Tagged => ({ type: TAG_DOUBLE, value }),
  string: (value: string): Tagged => ({ type: TAG_STRING, value }),
  byteArray: (value: ArrayLike<number>): Tagged => ({ type: TAG_BYTE_ARRAY, value: Int8Array.from(value) }),
  intArray: (value: ArrayLike<number>): Tagged => ({ type: TAG_INT_ARRAY, value: Int32Array.from(value) }),
  longArray: (value: ArrayLike<bigint>): Tagged => ({ type: TAG_LONG_ARRAY, value: BigInt64Array.from(value) }),
  list: (elementType: number, value: Tagged[]): Tagged => ({ type: TAG_LIST, elementType, value }),
  /** Entries keep the given order, so integer-like keys can be tested. */
  compound: (entries: Record<string, Tagged> | [string, Tagged][]): Tagged => ({
    type: TAG_COMPOUND,
    value: Array.isArray(entries) ? entries : Object.entries(entries),
  }),
};

export function writeNbt(root: Tagged, options: { name?: string; gzip?: boolean } = {}): Uint8Array {
  if (root.type !== TAG_COMPOUND) throw new Error('root must be a compound');
  const out = new ByteSink();
  out.u8(TAG_COMPOUND);
  out.string(options.name ?? '');
  writePayload(out, root);
  const bytes = out.bytes();
  return options.gzip ? gzipSync(bytes) : bytes;
}

function writePayload(out: ByteSink, tag: Tagged): void {
  switch (tag.type) {
    case TAG_BYTE: return out.fixed(1, (v) => v.setInt8(0, tag.value));
    case TAG_SHORT: return out.fixed(2, (v) => v.setInt16(0, tag.value));
    case TAG_INT: return out.fixed(4, (v) => v.setInt32(0, tag.value));
    case TAG_LONG: return out.fixed(8, (v) => v.setBigInt64(0, tag.value));
    case TAG_FLOAT: return out.fixed(4, (v) => v.setFloat32(0, tag.value));
    case TAG_DOUBLE: return out.fixed(8, (v) => v.setFloat64(0, tag.value));
    case TAG_STRING: return out.string(tag.value);
    case TAG_BYTE_ARRAY:
      out.fixed(4, (v) => v.setInt32(0, tag.value.length));
      return out.raw(new Uint8Array(tag.value.buffer, tag.value.byteOffset, tag.value.length));
    case TAG_INT_ARRAY:
      out.fixed(4, (v) => v.setInt32(0, tag.value.length));
      for (const n of tag.value) out.fixed(4, (v) => v.setInt32(0, n));
      return;
    case TAG_LONG_ARRAY:
      out.fixed(4, (v) => v.setInt32(0, tag.value.length));
      for (const n of tag.value) out.fixed(8, (v) => v.setBigInt64(0, n));
      return;
    case TAG_LIST:
      out.u8(tag.elementType);
      out.fixed(4, (v) => v.setInt32(0, tag.value.length));
      for (const e of tag.value) {
        if (e.type !== tag.elementType) throw new Error(`list of type ${tag.elementType} holds a ${e.type}`);
        writePayload(out, e);
      }
      return;
    case TAG_COMPOUND:
      for (const [key, value] of tag.value) {
        out.u8(value.type);
        out.string(key);
        writePayload(out, value);
      }
      out.u8(TAG_END);
      return;
  }
}

class ByteSink {
  private chunks: Uint8Array[] = [];

  u8(n: number): void {
    this.chunks.push(Uint8Array.of(n));
  }

  fixed(n: number, write: (view: DataView) => void): void {
    const b = new Uint8Array(n);
    write(new DataView(b.buffer));
    this.chunks.push(b);
  }

  raw(b: Uint8Array): void {
    this.chunks.push(b.slice());
  }

  string(s: string): void {
    const b = encodeModifiedUtf8(s);
    this.fixed(2, (v) => v.setUint16(0, b.length));
    this.chunks.push(b);
  }

  bytes(): Uint8Array {
    const total = this.chunks.reduce((n, c) => n + c.length, 0);
    const out = new Uint8Array(total);
    let at = 0;
    for (const c of this.chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  }
}
