/**
 * Boats, chest boats, rafts and chest rafts (`AbstractBoatRenderer`, `BoatModel`, `RaftModel`),
 * paddles at rest. The water patch (which only hides water inside the hull) isn't drawn.
 */

import { DEGREES, Pose, type EntityModel, type EntityPart } from '../builtin/boxes.ts';
import type { Entity } from '../types.ts';
import type { EntityKit } from './kit.ts';
import { pathOf, rotation, str } from './nbt.ts';
import type { EntityDrawing, EntitySource } from './types.ts';

/** Paddle angles at rest (`AbstractBoatModel.animatePaddle` with no rowing time). */
const PADDLE_X = -Math.PI / 3 + 0.5 * (Math.PI / 3 - Math.PI / 12);
const PADDLE_Y = -Math.PI / 4 + ((Math.sin(1) + 1) / 2) * (Math.PI / 2);
const PADDLE_Z = 0.19634954631328583;

function paddles(y: number, leftUv: readonly [number, number], rightUv: readonly [number, number]): EntityPart[] {
  return [
    {
      offset: [3, y, 9],
      rotation: [PADDLE_X, PADDLE_Y, PADDLE_Z],
      boxes: [
        { uv: leftUv, from: [-1, 0, -5], size: [2, 2, 18] },
        { uv: [leftUv[0], leftUv[1]], from: [-1.001, -3, 8], size: [1, 6, 7] },
      ],
    },
    {
      offset: [3, y, -9],
      rotation: [PADDLE_X, Math.PI - PADDLE_Y, PADDLE_Z],
      boxes: [
        { uv: rightUv, from: [-1, 0, -5], size: [2, 2, 18] },
        { uv: [rightUv[0], rightUv[1]], from: [0.001, -3, 8], size: [1, 6, 7] },
      ],
    },
  ];
}

const BOAT_PARTS: EntityPart[] = [
  { offset: [0, 3, 1], rotation: [Math.PI / 2, 0, 0], boxes: [{ uv: [0, 0], from: [-14, -9, -3], size: [28, 16, 3] }] },
  { offset: [-15, 4, 4], rotation: [0, (3 * Math.PI) / 2, 0], boxes: [{ uv: [0, 19], from: [-13, -7, -1], size: [18, 6, 2] }] },
  { offset: [15, 4, 0], rotation: [0, Math.PI / 2, 0], boxes: [{ uv: [0, 27], from: [-8, -7, -1], size: [16, 6, 2] }] },
  { offset: [0, 4, -9], rotation: [0, Math.PI, 0], boxes: [{ uv: [0, 35], from: [-14, -7, -1], size: [28, 6, 2] }] },
  { offset: [0, 4, 9], boxes: [{ uv: [0, 43], from: [-14, -7, -1], size: [28, 6, 2] }] },
  ...paddles(-5, [62, 0], [62, 20]),
];

const RAFT_PARTS: EntityPart[] = [
  {
    offset: [0, -2.1, 1],
    rotation: [1.5708, 0, 0],
    boxes: [
      { uv: [0, 0], from: [-14, -11, -4], size: [28, 20, 4] },
      { uv: [0, 0], from: [-14, -9, -8], size: [28, 16, 4] },
    ],
  },
  ...paddles(-4, [0, 24], [40, 24]),
];

function chestParts(bottomY: number, lidY: number, lockY: number): EntityPart[] {
  const r: [number, number, number] = [0, -Math.PI / 2, 0];
  return [
    { offset: [-2, bottomY, -6], rotation: r, boxes: [{ uv: [0, 76], from: [0, 0, 0], size: [12, 8, 12] }] },
    { offset: [-2, lidY, -6], rotation: r, boxes: [{ uv: [0, 59], from: [0, 0, 0], size: [12, 4, 12] }] },
    { offset: [-1, lockY, -1], rotation: r, boxes: [{ uv: [0, 59], from: [0, 0, 0], size: [2, 4, 1] }] },
  ];
}

export const BOAT_MODEL: EntityModel = { sheet: [128, 64], parts: BOAT_PARTS };
export const CHEST_BOAT_MODEL: EntityModel = { sheet: [128, 128], parts: [...BOAT_PARTS, ...chestParts(-5, -9, -6)] };
export const RAFT_MODEL: EntityModel = { sheet: [128, 64], parts: RAFT_PARTS };
export const CHEST_RAFT_MODEL: EntityModel = { sheet: [128, 128], parts: [...RAFT_PARTS, ...chestParts(-10.1, -14.1, -11.1)] };

/** The wood and kind of a boat entity: 26.3's `oak_chest_boat`, `bamboo_raft`, or the old `boat` + `Type`. */
export function boatKind(entity: Entity): { wood: string; chest: boolean; raft: boolean } | undefined {
  if (!entity.id.startsWith('minecraft:')) return undefined;
  const path = pathOf(entity.id);
  if (path === 'boat' || path === 'chest_boat') {
    return { wood: (str(entity.nbt, 'Type') ?? 'oak').toLowerCase(), chest: path === 'chest_boat', raft: false };
  }
  const m = /^(.+?)_(chest_)?(boat|raft)$/.exec(path);
  if (m === null) return undefined;
  return { wood: m[1]!, chest: m[2] !== undefined, raft: m[3] === 'raft' };
}

export function boatSource(kit: EntityKit): EntitySource {
  return {
    name: 'boat',
    draw(entity): EntityDrawing | undefined {
      const kind = boatKind(entity);
      if (kind === undefined) return undefined;
      const texture = `minecraft:entity/${kind.chest ? 'chest_boat' : 'boat'}/${kind.wood}`;
      if (!kit.hasTexture(texture)) return undefined;
      const model = kind.raft ? (kind.chest ? CHEST_RAFT_MODEL : RAFT_MODEL) : kind.chest ? CHEST_BOAT_MODEL : BOAT_MODEL;
      const [x, y, z] = entity.pos;
      const pose = Pose.IDENTITY.translate(x, y, z)
        .translate(0, 0.375, 0)
        .rotateY((180 - rotation(entity.nbt)[0]) * DEGREES)
        .scale(-1, -1, 1)
        .rotateY(90 * DEGREES);
      return { kind: 'drawn', pieces: [{ quads: kit.model(model, pose, texture, 'cutout'), lightAt: [x, y + 0.3, z] }] };
    },
  };
}
