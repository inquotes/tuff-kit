/**
 * Small readers for entity NBT as Litematica saves it (26.3 keys first, older keys as fallbacks).
 */

import { isCompound } from '../nbt/index.ts';
import { namespaced } from '../models/ids.ts';
import type { BlockState, NbtCompound, NbtValue, Vec3 } from '../types.ts';

export { isCompound };

export function compound(nbt: NbtCompound, key: string): NbtCompound | undefined {
  const value = nbt[key];
  return isCompound(value) ? value : undefined;
}

export function num(nbt: NbtCompound | undefined, key: string): number | undefined {
  const value = nbt?.[key];
  return typeof value === 'number' ? value : typeof value === 'bigint' ? Number(value) : undefined;
}

export function str(nbt: NbtCompound | undefined, key: string): string | undefined {
  const value = nbt?.[key];
  return typeof value === 'string' ? value : undefined;
}

/** A boolean saved as a byte (or anything numeric); `fallback` when absent. */
export function bool(nbt: NbtCompound | undefined, key: string, fallback = false): boolean {
  const value = num(nbt, key);
  return value === undefined ? fallback : value !== 0;
}

/** A list of numbers (`[x, y, z]`, `[yaw, pitch]`, …), or undefined when it isn't one of length `n`. */
export function numbers(value: NbtValue | undefined, n: number): number[] | undefined {
  if (Array.isArray(value)) {
    if (value.length !== n || !value.every((v) => typeof v === 'number')) return undefined;
    return value as number[];
  }
  if (value instanceof Int32Array && value.length === n) return Array.from(value);
  return undefined;
}

/** `Rotation: [yaw, pitch]` in degrees; zeros when absent. */
export function rotation(nbt: NbtCompound): readonly [yaw: number, pitch: number] {
  const r = numbers(nbt['Rotation'], 2);
  return r === undefined ? [0, 0] : [r[0]!, r[1]!];
}

/** A block position as `BlockPos.CODEC` writes it (int array), or a list, or `{X, Y, Z}`. */
export function blockPos(value: NbtValue | undefined): Vec3 | undefined {
  const list = numbers(value, 3);
  if (list !== undefined) return [list[0]!, list[1]!, list[2]!];
  if (isCompound(value)) {
    const x = num(value, 'X') ?? num(value, 'x');
    const y = num(value, 'Y') ?? num(value, 'y');
    const z = num(value, 'Z') ?? num(value, 'z');
    if (x !== undefined && y !== undefined && z !== undefined) return [x, y, z];
  }
  return undefined;
}

/** A block state as `BlockState.CODEC` writes it: `{Name, Properties}`. */
export function blockState(value: NbtValue | undefined): BlockState | undefined {
  if (!isCompound(value)) return undefined;
  const name = str(value, 'Name');
  if (name === undefined || name === '') return undefined;
  const properties: Record<string, string> = {};
  const props = compound(value, 'Properties');
  if (props !== undefined) for (const [k, v] of Object.entries(props)) properties[k] = String(v);
  return { name: name.includes(':') ? name : `minecraft:${name}`, properties };
}

/** `Direction.from3DDataValue`: 0 down, 1 up, 2 north, 3 south, 4 west, 5 east. */
export const DIRECTIONS_3D = ['down', 'up', 'north', 'south', 'west', 'east'] as const;
/** `Direction.from2DDataValue`: 0 south, 1 west, 2 north, 3 east. */
export const DIRECTIONS_2D = ['south', 'west', 'north', 'east'] as const;

export type Facing = (typeof DIRECTIONS_3D)[number];

export const STEP: Readonly<Record<Facing, Vec3>> = {
  down: [0, -1, 0],
  up: [0, 1, 0],
  north: [0, 0, -1],
  south: [0, 0, 1],
  west: [-1, 0, 0],
  east: [1, 0, 0],
};

/** `Direction.toYRot` for horizontal directions (south 0, west 90, north 180, east 270); 0 otherwise. */
export function yRotOf(direction: Facing): number {
  switch (direction) {
    case 'west':
      return 90;
    case 'north':
      return 180;
    case 'east':
      return 270;
    default:
      return 0;
  }
}

/** `Direction.getCounterClockWise` for horizontal directions. */
export function counterClockWise(direction: Facing): Facing {
  switch (direction) {
    case 'north':
      return 'west';
    case 'west':
      return 'south';
    case 'south':
      return 'east';
    case 'east':
      return 'north';
    default:
      return direction;
  }
}

/** A facing saved as a 3D data value (byte) or a name. */
export function facing3D(value: NbtValue | undefined): Facing | undefined {
  if (typeof value === 'number') return DIRECTIONS_3D[value];
  if (typeof value === 'string') return (DIRECTIONS_3D as readonly string[]).includes(value) ? (value as Facing) : undefined;
  return undefined;
}

/** A facing saved as a 2D data value (byte) or a name. */
export function facing2D(value: NbtValue | undefined): Facing | undefined {
  if (typeof value === 'number') return DIRECTIONS_2D[((value % 4) + 4) % 4];
  if (typeof value === 'string') return (DIRECTIONS_2D as readonly string[]).includes(value) ? (value as Facing) : undefined;
  return undefined;
}

export { namespaced };

/** The path of a `minecraft:` ID, or the whole ID for other namespaces. */
export function pathOf(id: string): string {
  return id.startsWith('minecraft:') ? id.slice('minecraft:'.length) : id;
}
