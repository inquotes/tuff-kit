import type { NbtCompound, NbtValue } from '../types.ts';

/** Whether an NBT value is a compound (not a list or an array). */
export function isCompound(value: NbtValue | undefined): value is NbtCompound {
  return value !== undefined && typeof value === 'object' && value !== null && !Array.isArray(value) && !ArrayBuffer.isView(value);
}
