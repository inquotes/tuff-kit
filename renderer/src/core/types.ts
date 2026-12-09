/**
 * Shared contracts between the renderer's modules.
 *
 * Everything under `src/core` is plain TypeScript: no DOM, no Node, no Electron and
 * no Three.js imports, so the same code runs in the app, in a hidden window for
 * headless Renders later, and in Vitest. Terms follow /GLOSSARY.md.
 *
 * Coordinates are Minecraft's: +x east, +y up, +z south. One block is one unit.
 */

export type Vec3 = readonly [x: number, y: number, z: number];

export type Direction = 'down' | 'up' | 'north' | 'south' | 'west' | 'east';

// ---------------------------------------------------------------------------
// NBT
// ---------------------------------------------------------------------------

/**
 * A parsed NBT value. Byte, short, int, float and double are `number`; long is
 * `bigint`; the arrays keep their typed-array form; lists are plain arrays and
 * compounds are plain objects. The tag type of a number is not kept.
 */
export type NbtValue =
  | number
  | bigint
  | string
  | Int8Array
  | Int32Array
  | BigInt64Array
  | NbtValue[]
  | NbtCompound;

export interface NbtCompound {
  [key: string]: NbtValue;
}

// ---------------------------------------------------------------------------
// Schematics
// ---------------------------------------------------------------------------

/** A block ID with its properties, e.g. `minecraft:oak_stairs` + `{facing: 'north', half: 'bottom', …}`. */
export interface BlockState {
  /** Namespaced ID, always with its namespace (`minecraft:stone`). */
  readonly name: string;
  /** Property values as the strings found in the file. Empty when the block has none. */
  readonly properties: Readonly<Record<string, string>>;
}

export interface BlockEntity {
  /** Cell position, in the coordinates of whatever holds this (Region-local in a Region, Volume cells in a BlockVolume). */
  readonly pos: Vec3;
  /** The block entity's saved data, as found in the file. */
  readonly nbt: NbtCompound;
}

export interface Entity {
  /** Namespaced entity ID (`minecraft:item_frame`). */
  readonly id: string;
  /** Position in blocks (not cells: fractional), in the coordinates of whatever holds this. */
  readonly pos: Vec3;
  readonly nbt: NbtCompound;
}

/**
 * One Region of a Schematic, normalised: `size` is always positive and `origin` is
 * the Region's minimum corner in Schematic coordinates, whatever sign the file's
 * `Size` had.
 */
export interface Region {
  readonly name: string;
  readonly origin: Vec3;
  readonly size: Vec3;
  /** The Region's Block-state table. */
  readonly states: readonly BlockState[];
  /** Index into `states` for each cell, at `x + z * size[0] + y * size[0] * size[2]`. */
  readonly cells: Uint32Array;
  readonly blockEntities: readonly BlockEntity[];
  readonly entities: readonly Entity[];
}

export interface Schematic {
  readonly name: string;
  readonly author: string;
  readonly description: string;
  /** Litematica's format `Version` (6 or 7). */
  readonly formatVersion: number;
  /** Minecraft's data version of the game the Schematic was saved in. */
  readonly dataVersion: number;
  /** In file order. */
  readonly regions: readonly Region[];
  /** Things the reader had to work around; shown to the user. */
  readonly warnings: readonly string[];
}

/** `regionOf` value for a cell no Region covers. */
export const NO_REGION = 0xffff;

/**
 * All Regions of a Schematic merged into one dense grid, which is what gets lit
 * and meshed. Where Regions overlap, the Region later in the file wins.
 */
export interface BlockVolume {
  /** Schematic coordinates of cell (0, 0, 0): the minimum corner over all Regions. */
  readonly origin: Vec3;
  readonly size: Vec3;
  /** Distinct block states over all Regions. Index 0 is always `minecraft:air`. */
  readonly states: readonly BlockState[];
  /** Index into `states` for each cell, at `x + z * size[0] + y * size[0] * size[2]`. Cells no Region covers are 0. */
  readonly cells: Uint32Array;
  /** Index into `regionNames` of the Region that supplied each cell, or `NO_REGION`. */
  readonly regionOf: Uint16Array;
  readonly regionNames: readonly string[];
  /** Block entities by cell index. */
  readonly blockEntities: ReadonlyMap<number, BlockEntity>;
  readonly entities: readonly Entity[];
  readonly warnings: readonly string[];
}

// ---------------------------------------------------------------------------
// Game assets
// ---------------------------------------------------------------------------

/**
 * A read-only bag of game files addressed by their path inside a jar or pack,
 * e.g. `assets/minecraft/blockstates/stone.json`. In memory and synchronous.
 */
export interface AssetSource {
  /** Shown in messages: `client jar 26.3`, a pack's name, `built-in`. */
  readonly label: string;
  has(path: string): boolean;
  read(path: string): Uint8Array | undefined;
  /** Every path that starts with `prefix`. */
  list(prefix: string): string[];
}

/** One model placement chosen by a blockstate file for a given BlockState. */
export interface ModelPlacement {
  /** Namespaced model ID (`minecraft:block/oak_stairs`). */
  readonly model: string;
  /** Rotation about each axis in degrees, as written in the blockstate file. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly uvlock: boolean;
}

export interface ModelFace {
  /** Namespaced texture ID with `#variables` already resolved (`minecraft:block/stone`). */
  readonly texture: string;
  /** `[u1, v1, u2, v2]` in 0–16 texture units; filled in from the element's shape when the file omits it. */
  readonly uv: readonly [number, number, number, number];
  /** Texture rotation in degrees: 0, 90, 180 or 270. */
  readonly rotation: number;
  readonly cullface: Direction | undefined;
  /** -1 when the face isn't tinted. */
  readonly tintIndex: number;
  /**
   * The texture was declared as `{ "sprite": …, "force_translucent": true }`: draw the face in the
   * translucent layer whatever its pixels (26.x has no `render_type`; the layer otherwise follows
   * the texture's pixels inside `uv`). Absent means false.
   */
  readonly forceTranslucent?: boolean;
}

export interface ModelElement {
  /** Corners in 0–16 block units (may go outside that range). */
  readonly from: Vec3;
  readonly to: Vec3;
  /**
   * `origin` is in 0–16 units; angles are degrees, any value (26.x no longer limits them to ±45 in
   * 22.5 steps). The second form is 26.x's multi-axis rotation: x, then y, then z, i.e. the matrix
   * Rz·Ry·Rx. `rescale` stretches each local axis by 1 / (largest |component| of that axis after rotating).
   */
  readonly rotation:
    | { readonly origin: Vec3; readonly axis: 'x' | 'y' | 'z'; readonly angle: number; readonly rescale: boolean }
    | {
        readonly origin: Vec3;
        readonly axis?: undefined;
        readonly x: number;
        readonly y: number;
        readonly z: number;
        readonly rescale: boolean;
      }
    | undefined;
  /** Always true for 26.3 models: the game no longer reads `shade`; see `shadeDirectionOverride`. */
  readonly shade: boolean;
  /**
   * 26.x's `shade_direction_override`: take the directional shade brightness for this direction
   * instead of the face's own (`up` = full brightness, what `"shade": false` used to mean).
   * Absent means no override.
   */
  readonly shadeDirectionOverride?: Direction;
  /** 0–15. */
  readonly lightEmission: number;
  readonly faces: Readonly<Partial<Record<Direction, ModelFace>>>;
}

/** A block model with its `parent` chain and texture variables resolved. */
export interface ResolvedModel {
  readonly id: string;
  /** Empty when the model has no geometry of its own (block entities, fluids). */
  readonly elements: readonly ModelElement[];
  readonly ambientOcclusion: boolean;
  /** The resolved texture variables, including `particle`. */
  readonly textures: Readonly<Record<string, string>>;
}

// ---------------------------------------------------------------------------
// Game files on disk (implemented in src/node, called from the Electron main process)
// ---------------------------------------------------------------------------

/** Where a client jar was found, in lookup order. */
export type ClientJarOrigin = 'flag' | 'launcher' | 'cache' | 'download';

export interface ClientJar {
  /** Target version the jar belongs to (`26.3`). */
  readonly version: string;
  readonly path: string;
  readonly origin: ClientJarOrigin;
}
