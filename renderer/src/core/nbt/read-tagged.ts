/**
 * Reads NBT keeping every tag type, so a file can be compared tag for tag with what
 * the writer makes, or its block entities and entities written back unchanged.
 * The app's reader is `parseNbt`; this one is simpler and slower.
 */
import { decodeModifiedUtf8 } from './mutf8.ts';
import {
  decompress, NbtError, TAG_BYTE, TAG_BYTE_ARRAY, TAG_COMPOUND, TAG_DOUBLE, TAG_END, TAG_FLOAT, TAG_INT, TAG_INT_ARRAY,
  TAG_LIST, TAG_LONG, TAG_LONG_ARRAY, TAG_SHORT, TAG_STRING,
} from './parse.ts';
import type { Tagged, TaggedCompound } from './tagged.ts';

export function parseTaggedNbt(bytes: Uint8Array): { name: string; value: TaggedCompound } {
  const data = decompress(bytes);
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let pos = 0;
  const need = (n: number) => {
    if (pos + n > data.length) throw new NbtError(`Invalid NBT: truncated input at offset ${pos}`);
  };
  const string = (): string => {
    need(2);
    const n = view.getUint16(pos);
    pos += 2;
    need(n);
    const s = decodeModifiedUtf8(data, pos, pos + n);
    if (s === undefined) throw new NbtError(`Invalid NBT: malformed string at offset ${pos}`);
    pos += n;
    return s;
  };
  const length = (): number => {
    need(4);
    const n = view.getInt32(pos);
    pos += 4;
    if (n < 0) throw new NbtError(`Invalid NBT: negative length at offset ${pos - 4}`);
    return n;
  };
  const payload = (type: number, depth: number): Tagged => {
    if (depth > 512) throw new NbtError('Invalid NBT: nesting deeper than 512');
    switch (type) {
      case TAG_BYTE: need(1); return { type, value: view.getInt8(pos++) };
      case TAG_SHORT: { need(2); const value = view.getInt16(pos); pos += 2; return { type, value }; }
      case TAG_INT: { need(4); const value = view.getInt32(pos); pos += 4; return { type, value }; }
      case TAG_LONG: { need(8); const value = view.getBigInt64(pos); pos += 8; return { type, value }; }
      case TAG_FLOAT: { need(4); const value = view.getFloat32(pos); pos += 4; return { type, value }; }
      case TAG_DOUBLE: { need(8); const value = view.getFloat64(pos); pos += 8; return { type, value }; }
      case TAG_STRING: return { type, value: string() };
      case TAG_BYTE_ARRAY: {
        const n = length();
        need(n);
        const value = new Int8Array(data.slice(pos, pos + n).buffer);
        pos += n;
        return { type, value };
      }
      case TAG_INT_ARRAY: {
        const n = length();
        need(n * 4);
        const value = new Int32Array(n);
        for (let i = 0; i < n; i++, pos += 4) value[i] = view.getInt32(pos);
        return { type, value };
      }
      case TAG_LONG_ARRAY: {
        const n = length();
        need(n * 8);
        const value = new BigInt64Array(n);
        for (let i = 0; i < n; i++, pos += 8) value[i] = view.getBigInt64(pos);
        return { type, value };
      }
      case TAG_LIST: {
        need(1);
        const elementType = data[pos++]!;
        const n = length();
        const value: Tagged[] = [];
        for (let i = 0; i < n; i++) value.push(payload(elementType, depth + 1));
        return { type, elementType, value };
      }
      case TAG_COMPOUND:
        return compound(depth);
      default:
        throw new NbtError(`Invalid NBT: unknown tag type ${type} at offset ${pos}`);
    }
  };
  const compound = (depth: number): TaggedCompound => {
    const value: [string, Tagged][] = [];
    for (;;) {
      need(1);
      const type = data[pos++]!;
      if (type === TAG_END) return { type: TAG_COMPOUND, value };
      const key = string();
      value.push([key, payload(type, depth + 1)]);
    }
  };

  need(1);
  const rootType = data[pos++];
  if (rootType !== TAG_COMPOUND) throw new NbtError(`Invalid NBT: root tag must be a compound (type 10), found type ${rootType}`);
  const name = string();
  return { name, value: compound(0) };
}
