/**
 * NBT values that keep their tag types, for writing. Parsed NBT (`NbtValue`) drops
 * the type of a number, so anything that is written back to a file is built from
 * these instead: `nbt.int(3)`, `nbt.list(TAG_INT, [...])`.
 */
import type { NbtCompound, NbtValue } from '../types.ts';
import {
  TAG_BYTE, TAG_BYTE_ARRAY, TAG_COMPOUND, TAG_DOUBLE, TAG_END, TAG_FLOAT, TAG_INT, TAG_INT_ARRAY, TAG_LIST,
  TAG_LONG, TAG_LONG_ARRAY, TAG_SHORT, TAG_STRING,
} from './parse.ts';

export type TaggedCompound = { type: typeof TAG_COMPOUND; value: [string, Tagged][] };
export type TaggedList = { type: typeof TAG_LIST; elementType: number; value: Tagged[] };

export type Tagged =
  | { type: typeof TAG_BYTE | typeof TAG_SHORT | typeof TAG_INT | typeof TAG_FLOAT | typeof TAG_DOUBLE; value: number }
  | { type: typeof TAG_LONG; value: bigint }
  | { type: typeof TAG_STRING; value: string }
  | { type: typeof TAG_BYTE_ARRAY; value: Int8Array }
  | { type: typeof TAG_INT_ARRAY; value: Int32Array }
  | { type: typeof TAG_LONG_ARRAY; value: BigInt64Array }
  | TaggedList
  | TaggedCompound;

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
  longArray: (value: ArrayLike<bigint>): Tagged => ({
    type: TAG_LONG_ARRAY,
    value: value instanceof BigInt64Array ? value : BigInt64Array.from(value),
  }),
  /** An empty list is written with element type END, as Minecraft does, whatever `elementType` says. */
  list: (elementType: number, value: Tagged[]): TaggedList => ({ type: TAG_LIST, elementType: value.length === 0 ? TAG_END : elementType, value }),
  /** Entries keep the given order, so integer-like keys can be tested. */
  compound: (entries: Record<string, Tagged> | [string, Tagged][]): TaggedCompound => ({
    type: TAG_COMPOUND,
    value: Array.isArray(entries) ? entries : Object.entries(entries),
  }),
};

/** The value under `key` in a typed compound (the last one if a key repeats). */
export function getTagged(compound: TaggedCompound, key: string): Tagged | undefined {
  let found: Tagged | undefined;
  for (const [k, v] of compound.value) if (k === key) found = v;
  return found;
}

/** Drops the tag types: the same value as `parseNbt` would give after writing and reading it back. */
export function untag(tag: TaggedCompound): NbtCompound;
export function untag(tag: Tagged): NbtValue;
export function untag(tag: Tagged): NbtValue {
  switch (tag.type) {
    case TAG_LIST:
      return tag.value.map((e) => untag(e));
    case TAG_COMPOUND: {
      const out: NbtCompound = {};
      for (const [k, v] of tag.value) {
        if (k === '__proto__') Object.defineProperty(out, k, { value: untag(v), enumerable: true, writable: true, configurable: true });
        else out[k] = untag(v);
      }
      return out;
    }
    case TAG_FLOAT:
      return Math.fround(tag.value);
    default:
      return tag.value;
  }
}
