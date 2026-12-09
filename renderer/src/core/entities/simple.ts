/**
 * Entities drawn as one small model: leash knots, end crystals and cushions.
 */

import { DEGREES, Pose, type EntityBox, type EntityModel } from '../builtin/boxes.ts';
import type { Entity } from '../types.ts';
import { attachedBlock, leashKnotBlock, leashKnotCenter } from './hanging.ts';
import type { EntityKit } from './kit.ts';
import { bool, rotation, str } from './nbt.ts';
import type { EntityDrawing, EntitySource } from './types.ts';

// ---------------------------------------------------------------------------
// Leash knot (`LeashKnotRenderer`, `LeashKnotModel`)
// ---------------------------------------------------------------------------

export const LEASH_KNOT_MODEL: EntityModel = {
  sheet: [32, 32],
  parts: [{ boxes: [{ uv: [0, 0], from: [-3, -8, -3], size: [6, 8, 6] }] }],
};
export const LEASH_KNOT_TEXTURE = 'minecraft:entity/lead_knot/lead_knot';

export function leashKnotSource(kit: EntityKit): EntitySource {
  return {
    name: 'leash-knot',
    draw(entity): EntityDrawing | undefined {
      if (entity.id !== 'minecraft:leash_knot') return undefined;
      const block = attachedBlock(entity, leashKnotCenter, leashKnotBlock);
      const c = leashKnotCenter(block);
      const quads = kit.model(LEASH_KNOT_MODEL, Pose.IDENTITY.translate(c[0], c[1], c[2]).scale(-1, -1, 1), LEASH_KNOT_TEXTURE, 'cutout');
      // The lead itself runs to the mob holding it, which the Schematic may not have; not drawn.
      return { kind: 'drawn', pieces: [{ quads, lightAt: c }] };
    },
  };
}

// ---------------------------------------------------------------------------
// End crystal (`EndCrystalRenderer`, `EndCrystalModel`), at age 0 (the bob and spin are animation)
// ---------------------------------------------------------------------------

export const END_CRYSTAL_TEXTURE = 'minecraft:entity/end_crystal/end_crystal';
const GLASS: EntityBox = { uv: [0, 0], from: [-4, -4, -4], size: [8, 8, 8] };
const CUBE: EntityBox = { uv: [32, 0], from: [-4, -4, -4], size: [8, 8, 8] };
const BASE: EntityBox = { uv: [0, 16], from: [-6, 0, -6], size: [12, 4, 12] };
const crystalPart = (box: EntityBox): EntityModel => ({ sheet: [64, 32], parts: [{ boxes: [box] }] });

/** Row-major 3×3 rotation of `angle` radians about a unit axis (Rodrigues). */
export function axisAngle(angle: number, x: number, y: number, z: number): number[] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  return [
    t * x * x + c, t * x * y - s * z, t * x * z + s * y,
    t * x * y + s * z, t * y * y + c, t * y * z - s * x,
    t * x * z - s * y, t * y * z + s * x, t * z * z + c,
  ];
}

/** `EndCrystalRenderer.getY`: the glass's bob, in blocks. */
export function crystalBob(age: number): number {
  const s = Math.sin(age * 0.2) / 2 + 0.5;
  return (s * s + s) * 0.4 - 1.4;
}

export function endCrystalSource(kit: EntityKit): EntitySource {
  return {
    name: 'end-crystal',
    draw(entity): EntityDrawing | undefined {
      if (entity.id !== 'minecraft:end_crystal') return undefined;
      const [x, y, z] = entity.pos;
      const root = Pose.IDENTITY.translate(x, y, z).scale(2, 2, 2).translate(0, -0.5, 0);
      const tilt = axisAngle(60 * DEGREES, Math.SQRT1_2, 0, Math.SQRT1_2);
      const outer = root.translate(0, (24 + (crystalBob(0) * 16) / 2) / 16, 0).linear(tilt);
      const inner = outer.linear(tilt).scale(0.875, 0.875, 0.875);
      const cube = inner.linear(tilt).scale(0.765625, 0.765625, 0.765625);
      const quads = [
        ...kit.model(crystalPart(GLASS), outer, END_CRYSTAL_TEXTURE, 'cutout'),
        ...kit.model(crystalPart(GLASS), inner, END_CRYSTAL_TEXTURE, 'cutout'),
        ...kit.model(crystalPart(CUBE), cube, END_CRYSTAL_TEXTURE, 'cutout'),
      ];
      if (bool(entity.nbt, 'ShowBottom', true)) quads.push(...kit.model(crystalPart(BASE), root, END_CRYSTAL_TEXTURE, 'cutout'));
      // The beam (`BeamTarget`) is not drawn.
      return { kind: 'drawn', pieces: [{ quads, lightAt: [x, y + 1.7, z] }] };
    },
  };
}

// ---------------------------------------------------------------------------
// Cushion (`CushionRenderer`)
// ---------------------------------------------------------------------------

export const CUSHION_MODEL: EntityModel = {
  sheet: [64, 64],
  parts: [{ offset: [23, 4, -7], boxes: [{ uv: [0, 0], from: [-31, -4, -1], size: [16, 4, 16], inflate: -0.005 }] }],
};

/** `Direction.fromYRot`, as the yaw of the nearest horizontal direction. */
export function snapYaw(yaw: number): number {
  return (Math.floor(yaw / 90 + 0.5) & 3) * 90;
}

export function cushionSource(kit: EntityKit): EntitySource {
  return {
    name: 'cushion',
    draw(entity: Entity): EntityDrawing | undefined {
      if (entity.id !== 'minecraft:cushion') return undefined;
      const color = (str(entity.nbt, 'color') ?? 'white').replace(/^minecraft:/, '');
      const texture = `minecraft:entity/cushion/${color}_cushion`;
      if (!kit.hasTexture(texture)) return undefined;
      const [x, y, z] = entity.pos;
      const pose = Pose.IDENTITY.translate(x, y, z)
        .rotateY((180 - snapYaw(rotation(entity.nbt)[0])) * DEGREES)
        .rotateX(180 * DEGREES)
        .translate(0, -0.25, 0);
      return { kind: 'drawn', pieces: [{ quads: kit.model(CUSHION_MODEL, pose, texture, 'cutout'), lightAt: [x, y + 0.1, z] }] };
    },
  };
}
