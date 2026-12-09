/**
 * Java's "modified UTF-8", used by NBT for every string: NUL is written as the two
 * bytes C0 80, and characters outside the BMP are written as two 3-byte surrogates
 * (CESU-8 style) rather than one 4-byte sequence. Decoding straight to UTF-16 code
 * units therefore handles both quirks without special cases.
 *
 * Returns `undefined` on malformed input so the caller can report where it was.
 */
export function decodeModifiedUtf8(bytes: Uint8Array, start: number, end: number): string | undefined {
  let ascii = true;
  for (let i = start; i < end; i++) {
    if (bytes[i]! >= 0x80) {
      ascii = false;
      break;
    }
  }
  if (ascii) return fromCodeUnits(bytes.subarray(start, end));

  const units = new Uint16Array(end - start);
  let n = 0;
  let i = start;
  while (i < end) {
    const a = bytes[i]!;
    if (a < 0x80) {
      units[n++] = a;
      i += 1;
    } else if ((a & 0xe0) === 0xc0) {
      if (i + 1 >= end) return undefined;
      const b = bytes[i + 1]!;
      if ((b & 0xc0) !== 0x80) return undefined;
      units[n++] = ((a & 0x1f) << 6) | (b & 0x3f);
      i += 2;
    } else if ((a & 0xf0) === 0xe0) {
      if (i + 2 >= end) return undefined;
      const b = bytes[i + 1]!;
      const c = bytes[i + 2]!;
      if ((b & 0xc0) !== 0x80 || (c & 0xc0) !== 0x80) return undefined;
      units[n++] = ((a & 0x0f) << 12) | ((b & 0x3f) << 6) | (c & 0x3f);
      i += 3;
    } else {
      return undefined;
    }
  }
  return fromCodeUnits(units.subarray(0, n));
}

function fromCodeUnits(units: Uint8Array | Uint16Array): string {
  let out = '';
  for (let k = 0; k < units.length; k += 4096) {
    out += String.fromCharCode.apply(null, units.subarray(k, k + 4096) as unknown as number[]);
  }
  return out;
}

/** Encodes a string as modified UTF-8 (used by the test writer). */
export function encodeModifiedUtf8(text: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const u = text.charCodeAt(i);
    if (u !== 0 && u < 0x80) out.push(u);
    else if (u < 0x800) out.push(0xc0 | (u >> 6), 0x80 | (u & 0x3f));
    else out.push(0xe0 | (u >> 12), 0x80 | ((u >> 6) & 0x3f), 0x80 | (u & 0x3f));
  }
  return Uint8Array.from(out);
}
