import type { BlockState } from '../types.ts';
import { blockLight, type BlockLight } from './blocks.ts';

/** Per-state light facts as flat arrays, indexed like `BlockVolume.states`. */
export interface LightTables {
  readonly dampening: Uint8Array;
  readonly emission: Uint8Array;
  readonly occlusion: Uint32Array;
  /** 1 for full opaque cubes (`BlockLight.solid`). */
  readonly solid: Uint8Array;
  /** Ambient-occlusion shade brightness, 0.2 or 1. */
  readonly shade: Float32Array;
  /** 1 for states drawn at full brightness (`BlockLight.emissive`). */
  readonly emissive: Uint8Array;
}

/** What a caller knows about a block the game doesn't define, e.g. from its model. */
export interface UnknownBlockHint {
  /** Its model is a full cube of opaque faces: treat it as stone. */
  readonly fullOpaqueCube: boolean;
}

const STONE: BlockLight = blockLight({ name: 'minecraft:stone', properties: {} });

/**
 * Builds the tables `computeLight` and the shaders read. Vanilla states use the game's facts;
 * other names come out as air unless `unknown` says they are full opaque cubes.
 */
export function buildLightTables(
  states: readonly BlockState[],
  unknown?: (state: BlockState, index: number) => UnknownBlockHint | undefined,
): LightTables {
  const isVanilla = (s: BlockState): boolean => s.name.startsWith('minecraft:') || !s.name.includes(':');
  const n = states.length;
  const tables = {
    dampening: new Uint8Array(n),
    emission: new Uint8Array(n),
    occlusion: new Uint32Array(n),
    solid: new Uint8Array(n),
    shade: new Float32Array(n),
    emissive: new Uint8Array(n),
  };
  states.forEach((state, i) => {
    let light = blockLight(state);
    if (!isVanilla(state) && unknown?.(state, i)?.fullOpaqueCube) light = STONE;
    tables.dampening[i] = light.dampening;
    tables.emission[i] = light.emission;
    tables.occlusion[i] = light.occlusion;
    tables.solid[i] = light.solid ? 1 : 0;
    tables.shade[i] = light.shade;
    tables.emissive[i] = light.emissive ? 1 : 0;
  });
  return tables;
}
