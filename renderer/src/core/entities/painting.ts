/**
 * Paintings (`PaintingRenderer`): a `width × height` block panel one sixteenth thick, the
 * variant's texture on the front, `painting/back` on the back and edges, lit per block.
 *
 * Variants come from the registry in the game files (`data/<ns>/painting_variant/<name>.json`:
 * `asset_id`, `width`, `height` in blocks), so every variant the jar knows is drawn.
 */

import { readJson } from '../assets/index.ts';
import { DEGREES, entityShade, Pose } from '../builtin/boxes.ts';
import type { CellQuad } from '../mesh/sources.ts';
import type { AssetSource, Entity, Vec3 } from '../types.ts';
import { attachedBlock, paintingBlock, paintingCenter } from './hanging.ts';
import type { EntityKit } from './kit.ts';
import { facing2D, isCompound, namespaced, str, yRotOf, type Facing } from './nbt.ts';
import type { EntityDrawing, EntityPiece, EntitySource } from './types.ts';

export const PAINTING_BACK = 'minecraft:painting/back';

export interface PaintingVariant {
  /** Texture ID (`minecraft:painting/kebab`). */
  readonly texture: string;
  readonly width: number;
  readonly height: number;
}

/** The registry's variant, or undefined for one the game files don't define. */
export function readPaintingVariant(assets: AssetSource, id: string): PaintingVariant | undefined {
  const full = namespaced(id.toLowerCase());
  const colon = full.indexOf(':');
  const json = readJson(assets, `data/${full.slice(0, colon)}/painting_variant/${full.slice(colon + 1)}.json`);
  if (!isCompound(json as never)) return undefined;
  const data = json as Record<string, unknown>;
  const asset = typeof data['asset_id'] === 'string' ? namespaced(data['asset_id']) : undefined;
  const width = typeof data['width'] === 'number' ? data['width'] : undefined;
  const height = typeof data['height'] === 'number' ? data['height'] : undefined;
  if (asset === undefined || width === undefined || height === undefined) return undefined;
  const c = asset.indexOf(':');
  return { texture: `${asset.slice(0, c)}:painting/${asset.slice(c + 1)}`, width, height };
}

/** The variant ID an entity names: 26.3's `variant`, 1.19–1.21's `variant`, 1.13–1.18's `Motive`. */
export function paintingVariantId(entity: Entity): string | undefined {
  const variant = entity.nbt['variant'];
  if (typeof variant === 'string') return variant;
  // An inline variant (a datapack painting written out whole) is read by its asset.
  if (isCompound(variant)) return str(variant, 'asset_id');
  return str(entity.nbt, 'Motive');
}

/** The direction it faces: `facing` (2D data value) or the old `Facing`. */
export function paintingFacing(entity: Entity): Facing {
  return facing2D(entity.nbt['facing'] ?? entity.nbt['Facing']) ?? 'south';
}

/** The painting's quads for one block (`i` across, `j` up) of a `w × h` panel, in the panel's local space. */
export function paintingBlockQuads(pose: Pose, front: string, w: number, h: number, i: number, j: number): CellQuad[] {
  const out: CellQuad[] = [];
  const z = 1 / 32;
  const x0 = -w / 2 + i;
  const x1 = x0 + 1;
  const y0 = -h / 2 + j;
  const y1 = y0 + 1;
  const fu0 = (w - i - 1) / w;
  const fu1 = (w - i) / w;
  const fv0 = (h - j - 1) / h;
  const fv1 = (h - j) / h;
  const e = 1 / 16;
  const quad = (texture: string, normal: Vec3, corners: readonly (readonly [number, number, number, number, number])[]) => {
    const positions: number[] = [];
    const uvs: number[] = [];
    for (const [x, y, zz, u, v] of corners) {
      positions.push(...pose.apply(x, y, zz));
      uvs.push(u, v);
    }
    const n = pose.normal(normal[0], normal[1], normal[2]);
    out.push({ positions, uvs, texture, layer: 0, shade: entityShade(n[0], n[1], n[2]), color: -1, emission: 0 });
  };
  quad(front, [0, 0, -1], [
    [x1, y0, -z, fu0, fv1],
    [x0, y0, -z, fu1, fv1],
    [x0, y1, -z, fu1, fv0],
    [x1, y1, -z, fu0, fv0],
  ]);
  quad(PAINTING_BACK, [0, 0, 1], [
    [x1, y1, z, 1, 0],
    [x0, y1, z, 0, 0],
    [x0, y0, z, 0, 1],
    [x1, y0, z, 1, 1],
  ]);
  if (j === h - 1) {
    quad(PAINTING_BACK, [0, 1, 0], [
      [x1, y1, -z, 0, 0],
      [x0, y1, -z, 1, 0],
      [x0, y1, z, 1, e],
      [x1, y1, z, 0, e],
    ]);
  }
  if (j === 0) {
    quad(PAINTING_BACK, [0, -1, 0], [
      [x1, y0, z, 0, 0],
      [x0, y0, z, 1, 0],
      [x0, y0, -z, 1, e],
      [x1, y0, -z, 0, e],
    ]);
  }
  if (i === w - 1) {
    quad(PAINTING_BACK, [-1, 0, 0], [
      [x1, y1, z, e, 0],
      [x1, y0, z, e, 1],
      [x1, y0, -z, 0, 1],
      [x1, y1, -z, 0, 0],
    ]);
  }
  if (i === 0) {
    quad(PAINTING_BACK, [1, 0, 0], [
      [x0, y1, -z, e, 0],
      [x0, y0, -z, e, 1],
      [x0, y0, z, 0, 1],
      [x0, y1, z, 0, 0],
    ]);
  }
  return out;
}

/** The panel's pose: at its centre, local −z facing out of the wall. */
export function paintingPose(center: Vec3, facing: Facing): Pose {
  return Pose.IDENTITY.translate(center[0], center[1], center[2]).rotateY((180 - yRotOf(facing)) * DEGREES);
}

export function paintingSource(kit: EntityKit): EntitySource {
  const variants = new Map<string, PaintingVariant | undefined>();
  const variant = (id: string) => {
    if (!variants.has(id)) variants.set(id, readPaintingVariant(kit.assets, id));
    return variants.get(id);
  };
  return {
    name: 'painting',
    draw(entity): EntityDrawing | undefined {
      if (entity.id !== 'minecraft:painting') return undefined;
      const id = paintingVariantId(entity);
      const found = id === undefined ? undefined : variant(id);
      // An unknown variant: the game falls back to the registry's default (kebab, 1 × 1).
      const v = found ?? variant('minecraft:kebab') ?? { texture: 'minecraft:painting/kebab', width: 1, height: 1 };
      const facing = paintingFacing(entity);
      const block = attachedBlock(
        entity,
        (b) => paintingCenter(b, facing, v.width, v.height),
        (p) => paintingBlock(p, facing, v.width, v.height),
      );
      const center = paintingCenter(block, facing, v.width, v.height);
      const pose = paintingPose(center, facing);
      const pieces: EntityPiece[] = [];
      for (let i = 0; i < v.width; i++) {
        for (let j = 0; j < v.height; j++) {
          const quads = paintingBlockQuads(pose, v.texture, v.width, v.height, i, j);
          // Light from the block this part of the panel hangs in.
          pieces.push({ quads, lightAt: pose.apply(-v.width / 2 + i + 0.5, -v.height / 2 + j + 0.5, 0) });
        }
      }
      return { kind: 'drawn', pieces, ...(found === undefined && { missing: [`variant ${id ?? '(none)'} (not in the game files; drawn as kebab)`] }) };
    },
  };
}
