import { describe, expect, it } from 'vitest';
import { compoundKeys, NbtError, parseNbt } from './parse.ts';
import { TAG_COMPOUND, TAG_END, TAG_INT, TAG_STRING } from './parse.ts';
import { nbt, writeNbt } from './test-writer.ts';
import { encodeModifiedUtf8 } from './mutf8.ts';

const everyTag = nbt.compound({
  byte: nbt.byte(-5),
  short: nbt.short(-30000),
  int: nbt.int(-2_000_000_000),
  long: nbt.long(-9_000_000_000_000_000_000n),
  float: nbt.float(1.5),
  double: nbt.double(-0.1),
  string: nbt.string('stone'),
  bytes: nbt.byteArray([1, -2, 127]),
  ints: nbt.intArray([1, -1, 0x7fffffff]),
  longs: nbt.longArray([1n, -1n, 0x0123456789abcdefn]),
  list: nbt.list(TAG_INT, [nbt.int(1), nbt.int(2)]),
  emptyList: nbt.list(TAG_END, []),
  nested: nbt.compound({ inner: nbt.list(TAG_STRING, [nbt.string('a')]) }),
});

describe('parseNbt', () => {
  it('reads every tag type, uncompressed and gzipped', () => {
    for (const gzip of [false, true]) {
      const { name, value } = parseNbt(writeNbt(everyTag, { name: 'root', gzip }));
      expect(name).toBe('root');
      expect(value).toEqual({
        byte: -5,
        short: -30000,
        int: -2_000_000_000,
        long: -9_000_000_000_000_000_000n,
        float: 1.5,
        double: -0.1,
        string: 'stone',
        bytes: Int8Array.of(1, -2, 127),
        ints: Int32Array.of(1, -1, 0x7fffffff),
        longs: BigInt64Array.of(1n, -1n, 0x0123456789abcdefn),
        list: [1, 2],
        emptyList: [],
        nested: { inner: ['a'] },
      });
    }
  });

  it('decodes modified UTF-8: NUL as C0 80, astral characters as surrogate pairs', () => {
    const text = 'a\u0000é€😀z';
    const bytes = encodeModifiedUtf8(text);
    expect(Array.from(bytes.subarray(1, 3))).toEqual([0xc0, 0x80]);
    expect(bytes.includes(0xf0)).toBe(false); // no 4-byte sequences
    expect(parseNbt(writeNbt(nbt.compound({ s: nbt.string(text) }))).value['s']).toBe(text);
  });

  it('keeps file order of integer-like keys via compoundKeys', () => {
    const { value } = parseNbt(writeNbt(nbt.compound([['b', nbt.int(0)], ['2', nbt.int(0)], ['1', nbt.int(0)]])));
    expect(Object.keys(value)).toEqual(['1', '2', 'b']);
    expect(compoundKeys(value)).toEqual(['b', '2', '1']);
  });

  it('treats a "__proto__" key as data', () => {
    const { value } = parseNbt(writeNbt(nbt.compound({ ['__proto__']: nbt.int(7) })));
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
    expect(Object.keys(value)).toEqual(['__proto__']);
  });

  it('reports truncated input with the tag path', () => {
    const bytes = writeNbt(nbt.compound({ a: nbt.compound({ b: nbt.longArray([1n, 2n, 3n]) }) }));
    for (let cut = 1; cut < bytes.length; cut++) {
      expect(() => parseNbt(bytes.subarray(0, cut)), `cut at ${cut}`).toThrow(NbtError);
    }
    expect(() => parseNbt(bytes.subarray(0, bytes.length - 5))).toThrow(/truncated input: long array .* at a\.b/);
  });

  it('reports truncated gzip, empty input, a non-compound root and unknown tag types', () => {
    const gz = writeNbt(everyTag, { gzip: true });
    expect(() => parseNbt(gz.subarray(0, gz.length - 10))).toThrow(/corrupt or truncated gzip/);
    expect(() => parseNbt(new Uint8Array())).toThrow(/empty/);
    expect(() => parseNbt(Uint8Array.of(TAG_INT, 0, 0, 0, 0, 0, 1))).toThrow(/root tag must be a compound/);
    expect(() => parseNbt(Uint8Array.of(TAG_COMPOUND, 0, 0, 42, 0, 1, 0x78))).toThrow(/unknown tag type 42/);
  });

  it('rejects malformed strings and negative lengths', () => {
    expect(() => parseNbt(Uint8Array.of(TAG_COMPOUND, 0, 1, 0xff, 0))).toThrow(/malformed modified UTF-8/);
    expect(() => parseNbt(Uint8Array.of(TAG_COMPOUND, 0, 0, 11, 0, 1, 0x61, 0xff, 0xff, 0xff, 0xff, 0))).toThrow(
      /negative int array length/,
    );
  });

  it('rejects absurd nesting instead of overflowing the stack', () => {
    const deep = new Uint8Array(3 + 2000 * 3 + 2000);
    deep.set([TAG_COMPOUND, 0, 0]);
    for (let i = 0; i < 2000; i++) deep.set([TAG_COMPOUND, 0, 0], 3 + i * 3);
    expect(() => parseNbt(deep)).toThrow(/nesting deeper than 512/);
  });
});
