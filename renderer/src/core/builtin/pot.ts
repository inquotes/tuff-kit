/**
 * Decorated pots: the game's `DecoratedPotRenderer` (26.3), written from its layer definitions
 * and checked against the jar. The base layer (`decorated_pot_base`, 32×32) has the neck (an
 * 8×3×8 lip shrunk by 0.1 over a 6×1×6 collar grown by 0.2, built upside down and turned over)
 * and flat 14×14 top and bottom; the sides layer (16×16) is one 14×16 plane per side, each
 * drawn with its sherd's pattern texture or the plain `decorated_pot_side`. All one-sided and
 * opaque (`entitySolid`). `facing` turns the pot by 180° - yRot about the block centre, so the
 * front side faces away from `facing`.
 *
 * Sherds come from the block entity's `sherds`: in 26.3 a compound with optional `back`,
 * `left`, `right`, `front`, each an item (an ID string or a compound with `id`); older saves
 * hold a list of item IDs in the order back, left, right, front. An item gives a pattern when
 * it is a `<name>_pottery_sherd` (the item's `provides_pottery_pattern` is `minecraft:<name>`),
 * and the pattern's texture is `entity/decorated_pot/<asset_id>` from the jar's
 * `decorated_pot_pattern` registry. Anything else (brick, nothing) is the plain side.
 */

import type { BlockEntity, NbtCompound, NbtValue } from '../types.ts';
import type { GeometrySource, SourceContext, StatePart } from '../mesh/sources.ts';
import { readJson } from '../assets/index.ts';
import { isCompound } from '../nbt/index.ts';
import { bakeEntityModel, DEGREES, horizontalYRot, Pose, type EntityModel } from './boxes.ts';
import type { CellQuad } from '../mesh/sources.ts';

export const POT_BASE_TEXTURE = 'minecraft:entity/decorated_pot/decorated_pot_base';
export const POT_SIDE_TEXTURE = 'minecraft:entity/decorated_pot/decorated_pot_side';

export const POT_BASE_MODEL: EntityModel = {
  sheet: [32, 32],
  parts: [
    {
      // neck
      offset: [0, 37, 16],
      rotation: [Math.PI, 0, 0],
      boxes: [
        { uv: [0, 0], from: [4, 17, 4], size: [8, 3, 8], inflate: -0.1 },
        { uv: [0, 5], from: [5, 20, 5], size: [6, 1, 6], inflate: 0.2 },
      ],
    },
    { offset: [1, 16, 1], boxes: [{ uv: [-14, 13], from: [0, 0, 0], size: [14, 0, 14] }] }, // top
    { offset: [1, 0, 1], boxes: [{ uv: [-14, 13], from: [0, 0, 0], size: [14, 0, 14] }] }, // bottom
  ],
};

export type PotSide = 'back' | 'left' | 'right' | 'front';
export const POT_SIDES: readonly PotSide[] = ['back', 'left', 'right', 'front'];

const SIDE_PLANE = { uv: [1, 0], from: [0, 0, 0], size: [14, 16, 0], faces: ['north'] } as const;

/** One side plane per side, as `createSidesLayer` places them. */
export const POT_SIDE_MODELS: Readonly<Record<PotSide, EntityModel>> = {
  back: { sheet: [16, 16], parts: [{ offset: [15, 16, 1], rotation: [0, 0, Math.PI], boxes: [SIDE_PLANE] }] },
  left: { sheet: [16, 16], parts: [{ offset: [1, 16, 1], rotation: [0, -Math.PI / 2, Math.PI], boxes: [SIDE_PLANE] }] },
  right: { sheet: [16, 16], parts: [{ offset: [15, 16, 15], rotation: [0, Math.PI / 2, Math.PI], boxes: [SIDE_PLANE] }] },
  front: { sheet: [16, 16], parts: [{ offset: [1, 16, 15], rotation: [Math.PI, 0, 0], boxes: [SIDE_PLANE] }] },
};

/** `DecoratedPotRenderer.createModelTransformation`: a turn by 180° - yRot about the block centre. */
export function potPose(facing: string | undefined): Pose {
  const yRot = horizontalYRot(facing) ?? 0;
  return Pose.IDENTITY.translate(0.5, 0.5, 0.5).rotateY((180 - yRot) * DEGREES).translate(-0.5, -0.5, -0.5);
}

/** The sherd item ID on each side, from a pot's block entity data (either layout); undefined where there is none. */
export function potSherds(nbt: NbtCompound | undefined): Record<PotSide, string | undefined> {
  const out: Record<PotSide, string | undefined> = { back: undefined, left: undefined, right: undefined, front: undefined };
  const sherds = nbt?.['sherds'];
  if (Array.isArray(sherds)) {
    POT_SIDES.forEach((side, i) => (out[side] = itemId(sherds[i])));
  } else if (isCompound(sherds)) {
    for (const side of POT_SIDES) out[side] = itemId(sherds[side]);
  }
  return out;
}


function itemId(value: NbtValue | undefined): string | undefined {
  if (typeof value === 'string') return value;
  if (isCompound(value) && typeof value['id'] === 'string') return value['id'];
  return undefined;
}

/** The pattern ID an item provides (`minecraft:<name>_pottery_sherd` → `minecraft:<name>`). */
export function sherdPattern(item: string | undefined): string | undefined {
  if (item === undefined) return undefined;
  const id = item.includes(':') ? item : `minecraft:${item}`;
  const match = /^([a-z0-9_.-]+):([a-z0-9_./-]+)_pottery_sherd$/.exec(id);
  return match === null ? undefined : `${match[1]}:${match[2]}`;
}

/** Pattern ID → texture ID, from the asset stack's `decorated_pot_pattern` registry. */
export function potPatternTextures(context: Pick<SourceContext, 'assets'>): Map<string, string> {
  const out = new Map<string, string>();
  const prefix = 'data/';
  for (const path of context.assets.list(prefix)) {
    const match = /^data\/([^/]+)\/decorated_pot_pattern\/(.+)\.json$/.exec(path);
    if (match === null) continue;
    let asset: unknown;
    try {
      asset = (readJson(context.assets, path) as { asset_id?: unknown } | undefined)?.asset_id;
    } catch {
      continue;
    }
    if (typeof asset !== 'string') continue;
    const [namespace, name] = asset.includes(':') ? asset.split(':', 2) : ['minecraft', asset];
    const texture = `${namespace}:entity/decorated_pot/${name}`;
    if (context.assets.has(`assets/${namespace}/textures/entity/decorated_pot/${name}.png`)) out.set(`${match[1]}:${match[2]}`, texture);
  }
  return out;
}

export function decoratedPotSource(context: SourceContext): GeometrySource {
  let patterns: Map<string, string> | undefined;
  const cache = new Map<string, readonly CellQuad[]>();

  const quadsFor = (facing: string | undefined, sides: Record<PotSide, string>): readonly CellQuad[] => {
    const key = `${facing}|${sides.back}|${sides.left}|${sides.right}|${sides.front}`;
    let quads = cache.get(key);
    if (quads === undefined) {
      const pose = potPose(facing);
      const all = bakeEntityModel(POT_BASE_MODEL, pose, { texture: POT_BASE_TEXTURE, renderType: 'solid' });
      for (const side of POT_SIDES) all.push(...bakeEntityModel(POT_SIDE_MODELS[side], pose, { texture: sides[side], renderType: 'solid' }));
      quads = all;
      cache.set(key, quads);
    }
    return quads;
  };

  return {
    name: 'decorated pot',
    resolve(state) {
      if (state.name !== 'minecraft:decorated_pot') return undefined;
      patterns ??= potPatternTextures(context);
      const table = patterns;
      const facing = state.properties['facing'];
      const sideTexture = (item: string | undefined) => table.get(sherdPattern(item) ?? '') ?? POT_SIDE_TEXTURE;
      const texturesOf = (entity: BlockEntity | undefined): Record<PotSide, string> => {
        const sherds = potSherds(entity?.nbt);
        return { back: sideTexture(sherds.back), left: sideTexture(sherds.left), right: sideTexture(sherds.right), front: sideTexture(sherds.front) };
      };
      const part: StatePart = {
        kind: 'cell',
        textures: [POT_BASE_TEXTURE, POT_SIDE_TEXTURE, ...new Set(table.values())],
        emit(cell, out) {
          const quads = quadsFor(facing, texturesOf(cell.blockEntity));
          for (let i = 0; i < quads.length; i++) out.quad(quads[i]!);
        },
      };
      return { part };
    },
  };
}
