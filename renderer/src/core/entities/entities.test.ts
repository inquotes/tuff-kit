import { describe, expect, it } from 'vitest';
import { Pose } from '../builtin/boxes.ts';
import { nbt } from '../nbt/test-writer.ts';
import { CUTOUT, SOLID, type TextureLookup } from '../mesh/bake.ts';
import { VolumeMesher, type FreeQuads } from '../mesh/mesher.ts';
import type { CellQuad } from '../mesh/sources.ts';
import { buildVolume, parseLitematic } from '../schematic/index.ts';
import { litematic } from '../schematic/test-litematic.ts';
import { NO_REGION, type BlockState, type BlockVolume, type Entity, type Vec3 } from '../types.ts';
import { armorStandModel, DEFAULT_POSE, partTransform, readStandPose, standPartPoses, type StandOptions } from './armorStand.ts';
import { displayPose, readTransformation } from './display.ts';
import { attachedBlock, itemFrameBlock, itemFrameCenter, paintingBlock, paintingCenter } from './hanging.ts';
import { framePose, heldItemPose, mapPose } from './itemFrame.ts';
import { cartPlacement } from './minecart.ts';
import { STEP, type Facing } from './nbt.ts';
import { paintingBlockQuads, paintingPose } from './painting.ts';
import { cellIndex, planEntities } from './plan.ts';
import type { EntitySource } from './types.ts';

const close = (a: readonly number[], b: readonly number[], digits = 5) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, digits));
const sub = (a: readonly number[], b: readonly number[]): Vec3 => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
const FACINGS: Facing[] = ['down', 'up', 'north', 'south', 'west', 'east'];
const HORIZONTAL: Facing[] = ['north', 'south', 'west', 'east'];
const AIR: BlockState = { name: 'minecraft:air', properties: {} };

// ---------------------------------------------------------------------------
// Hanging entities as Litematica stores them
// ---------------------------------------------------------------------------

describe('hanging-entity positions', () => {
  it('item frames sit 1/32 off the wall, and the block comes back from the centre', () => {
    for (const f of FACINGS) {
      const c = itemFrameCenter([4, 5, 6], f);
      const s = STEP[f];
      close(c, [4.5 - s[0] * 0.46875, 5.5 - s[1] * 0.46875, 6.5 - s[2] * 0.46875]);
      expect(itemFrameBlock(c, f)).toEqual([4, 5, 6]);
    }
  });

  it('paintings centre on their block, even sizes half a block towards the counter-clockwise side and up', () => {
    // 1 × 1 facing south: the block's centre pushed 1/32 off the wall behind it (north).
    close(paintingCenter([5, 3, 7], 'south', 1, 1), [5.5, 3.5, 7.03125]);
    // 2 × 1 facing south: counter-clockwise of south is east.
    close(paintingCenter([5, 3, 7], 'south', 2, 1), [6, 3.5, 7.03125]);
    // 2 × 2 facing north: counter-clockwise of north is west; half a block up.
    close(paintingCenter([5, 3, 7], 'north', 2, 2), [5, 4, 7.96875]);
    // 4 × 3 facing west: counter-clockwise of west is south; odd height stays centred.
    close(paintingCenter([5, 3, 7], 'west', 4, 3), [5.96875, 3.5, 8]);
    // 3 × 4 facing east: counter-clockwise of east is north; odd width centred, even height up.
    close(paintingCenter([5, 3, 7], 'east', 3, 4), [5.03125, 4, 7.5]);
    for (const f of HORIZONTAL) {
      for (const [w, h] of [[1, 1], [2, 1], [1, 2], [3, 3], [4, 2], [4, 4], [3, 4]] as const) {
        expect(paintingBlock(paintingCenter([5, 3, 7], f, w, h), f, w, h)).toEqual([5, 3, 7]);
      }
    }
  });

  it('a frame saved by Litematica in a Region with negative size lands on its wall block', () => {
    // World: Region corner (pos1) at (10, 0, 10), size (−4, 3, −4): it spans x 7..10, z 7..10.
    // A frame in block (8, 1, 9) facing east, on a wall block at (7, 1, 9).
    // Litematica writes Pos = world − pos1 and block_pos = block − pos1.
    const world = itemFrameCenter([8, 1, 9], 'east');
    const bytes = litematic([
      {
        name: 'r',
        position: [10, 0, 10],
        size: [-4, 3, -4],
        table: [{ name: 'minecraft:air' }, { name: 'minecraft:stone' }],
        // Cell order is the normalised (minimum-corner) order: the wall at world (7, 1, 9) is cell (0, 1, 2).
        cells: Array.from({ length: 4 * 3 * 4 }, (_, i) => (i === 0 + 2 * 4 + 1 * 16 ? 1 : 0)),
        entities: [
          {
            id: 'minecraft:item_frame',
            pos: [world[0] - 10, world[1] - 0, world[2] - 10],
            nbt: { Facing: nbt.byte(5), block_pos: nbt.intArray([8 - 10, 1, 9 - 10]) },
          },
        ],
      },
    ]);
    const volume = buildVolume(parseLitematic(bytes));
    expect(volume.size).toEqual([4, 3, 4]);
    const frame = volume.entities[0]!;
    close(frame.pos, [1.03125, 1.5, 2.5]);
    const block = attachedBlock(frame, (b) => itemFrameCenter(b, 'east'), (p) => itemFrameBlock(p, 'east'));
    expect(block).toEqual([1, 1, 2]);
    // The wall is the block behind it.
    const wall = sub(block, STEP.east);
    expect(volume.states[volume.cells[wall[0] + wall[2] * 4 + wall[1] * 16]!]!.name).toBe('minecraft:stone');
  });

  it('a block position in world coordinates (another tool) is not trusted; the block comes from the position', () => {
    const entity: Entity = {
      id: 'minecraft:painting',
      pos: [3.5, 2.5, 4.96875],
      nbt: { Pos: [3.5, 2.5, 4.96875], block_pos: new Int32Array([1203, 70, -88]) },
    };
    expect(attachedBlock(entity, (b) => paintingCenter(b, 'north', 1, 1), (p) => paintingBlock(p, 'north', 1, 1))).toEqual([3, 2, 4]);
  });

  it('old saves (TileX/Y/Z) are read the same way', () => {
    const c = paintingCenter([3, 2, 4], 'south', 2, 2);
    const entity: Entity = { id: 'minecraft:painting', pos: [c[0] + 20, c[1], c[2] + 20], nbt: { Pos: [c[0], c[1], c[2]], TileX: 3, TileY: 2, TileZ: 4 } };
    expect(attachedBlock(entity, (b) => paintingCenter(b, 'south', 2, 2), (p) => paintingBlock(p, 'south', 2, 2))).toEqual([23, 2, 24]);
  });
});

// ---------------------------------------------------------------------------
// Paintings
// ---------------------------------------------------------------------------

function bounds(quads: readonly CellQuad[]): { min: Vec3; max: Vec3 } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const q of quads) {
    for (let i = 0; i < 12; i++) {
      const a = i % 3;
      min[a] = Math.min(min[a]!, q.positions[i]!);
      max[a] = Math.max(max[a]!, q.positions[i]!);
    }
  }
  return { min, max };
}

/** The quad's facing from its winding (counter-clockwise front). */
function facingOf(q: CellQuad): Vec3 {
  const p = q.positions;
  const u = [p[3]! - p[0]!, p[4]! - p[1]!, p[5]! - p[2]!];
  const v = [p[6]! - p[0]!, p[7]! - p[1]!, p[8]! - p[2]!];
  const n: Vec3 = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
  const l = Math.hypot(...n);
  return [n[0] / l, n[1] / l, n[2] / l];
}

describe('paintings', () => {
  it('a w × h panel covers w × h blocks of wall, 1/16 thick, centred on its centre', () => {
    for (const f of HORIZONTAL) {
      for (const [w, h] of [[1, 1], [2, 1], [4, 3], [3, 4], [4, 4]] as const) {
        const center = paintingCenter([10, 10, 10], f, w, h);
        const pose = paintingPose(center, f);
        const quads: CellQuad[] = [];
        for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) quads.push(...paintingBlockQuads(pose, 'minecraft:painting/kebab', w, h, i, j));
        // Front and back per block, plus the rim: 2w top/bottom, 2h sides.
        expect(quads.length).toBe(2 * w * h + 2 * w + 2 * h);
        const b = bounds(quads);
        const size = sub(b.max, b.min);
        const along = f === 'north' || f === 'south' ? size[0] : size[2];
        const across = f === 'north' || f === 'south' ? size[2] : size[0];
        expect(along).toBeCloseTo(w);
        expect(size[1]).toBeCloseTo(h);
        expect(across).toBeCloseTo(1 / 16);
        close([(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2], center);
        // The back touches the wall: the face of the block behind the painting's block.
        const wallPlane = f === 'south' ? 10 : f === 'north' ? 11 : f === 'east' ? 10 : 11;
        const back = f === 'south' ? b.min[2] : f === 'north' ? b.max[2] : f === 'east' ? b.min[0] : b.max[0];
        expect(back).toBeCloseTo(wallPlane);
      }
    }
  });

  it('the front faces out of the wall, upright, unmirrored', () => {
    for (const f of HORIZONTAL) {
      const pose = paintingPose(paintingCenter([0, 0, 0], f, 2, 1), f);
      const [front] = paintingBlockQuads(pose, 'minecraft:painting/x', 2, 1, 0, 0);
      close(facingOf(front!), STEP[f]);
      // uv (0, 0) is the texture's top-left: seen from the front, the left of the left block.
      const corners = [0, 1, 2, 3].map((k) => ({ p: [front!.positions[k * 3]!, front!.positions[k * 3 + 1]!, front!.positions[k * 3 + 2]!], u: front!.uvs[k * 2]!, v: front!.uvs[k * 2 + 1]! }));
      const right = STEP[f === 'south' ? 'east' : f === 'north' ? 'west' : f === 'west' ? 'south' : 'north'];
      const topLeft = corners.reduce((a, c) => (c.p[1]! - (c.p[0]! * right[0] + c.p[2]! * right[2]) > a.p[1]! - (a.p[0]! * right[0] + a.p[2]! * right[2]) ? c : a));
      expect(topLeft.v).toBeCloseTo(0);
      // Block 0 of a 2-wide painting is the right half (seen from the front): its u runs 0.5..1.
      expect(Math.min(...corners.map((c) => c.u))).toBeCloseTo(0.5);
    }
  });
});

// ---------------------------------------------------------------------------
// Item frames
// ---------------------------------------------------------------------------

describe('item frames', () => {
  it('local −z points out of the wall for every facing', () => {
    for (const f of FACINGS) {
      const pose = framePose(itemFrameCenter([0, 0, 0], f), f);
      close(pose.normal(0, 0, -1), STEP[f]);
      // The pose's origin is the block's centre.
      close(pose.apply(0, 0, 0), [0.5, 0.5, 0.5]);
    }
  });

  it('item rotation turns clockwise as seen from the front, 45° a step', () => {
    const f: Facing = 'south';
    const frame = framePose(itemFrameCenter([0, 0, 0], f), f);
    const up = (r: number) => {
      const p = heldItemPose(frame, r, false);
      const d = sub(p.apply(0, 1, 0), p.apply(0, 0, 0));
      const l = Math.hypot(...d);
      return d.map((x) => x / l);
    };
    close(up(0), [0, 1, 0]);
    // Facing south the viewer looks north: their right is east.
    close(up(2), [1, 0, 0]);
    close(up(4), [0, -1, 0]);
    close(up(6), [-1, 0, 0]);
    close(up(1), [Math.SQRT1_2, Math.SQRT1_2, 0]);
    // Held items: half size, 0.4375 back from the centre (towards the wall), 0.5 when invisible.
    close(heldItemPose(frame, 0, false).apply(0, 0, 0), [0.5, 0.5, 0.0625]);
    close(heldItemPose(frame, 0, true).apply(0, 0, 0), [0.5, 0.5, 0]);
    expect(Math.hypot(...sub(heldItemPose(frame, 3, false).apply(1, 0, 0), heldItemPose(frame, 3, false).apply(0, 0, 0)))).toBeCloseTo(0.5);
  });

  it('a framed map covers the block face, a quarter turn per two item rotations', () => {
    const f: Facing = 'west';
    const frame = framePose(itemFrameCenter([0, 0, 0], f), f);
    for (const r of [0, 1, 2, 3]) {
      const m = mapPose(frame, r, false);
      const corners = [m.apply(0, 0, 0), m.apply(128, 128, 0)];
      // 128 map units are one block, flat on the frame's face.
      expect(Math.abs(corners[0]![0] - corners[1]![0])).toBeCloseTo(0);
      expect(Math.abs(corners[0]![1] - corners[1]![1])).toBeCloseTo(1);
      expect(Math.abs(corners[0]![2] - corners[1]![2])).toBeCloseTo(1);
    }
    // Map top-left (0, 0) is at the top-left seen from the front (facing west the viewer looks east; their left is north).
    const tl = mapPose(frame, 0, false).apply(0, 0, 0);
    expect(tl[1]).toBeCloseTo(1);
    expect(tl[2]).toBeCloseTo(0);
  });
});

// ---------------------------------------------------------------------------
// Minecarts
// ---------------------------------------------------------------------------

describe('minecart orientation on rails', () => {
  const world = (rails: Record<string, string>) => (x: number, y: number, z: number): BlockState => {
    const shape = rails[`${x},${y},${z}`];
    return shape === undefined ? AIR : { name: 'minecraft:rail', properties: { shape } };
  };

  it('lies along straight rails', () => {
    const ns = cartPlacement(world({ '0,0,0': 'north_south' }), [0.5, 0, 0.5], 33, 0);
    expect(ns.onRail).toBe(true);
    expect(((ns.yaw % 180) + 180) % 180).toBeCloseTo(90);
    expect(ns.pitch).toBeCloseTo(0);
    const ew = cartPlacement(world({ '0,0,0': 'east_west' }), [0.5, 0, 0.5], 33, 0);
    expect(((ew.yaw % 180) + 180) % 180).toBeCloseTo(0);
    // Centred on the rail, 1/16 above the block.
    close(ew.origin, [0.5, 0.0625, 0.5]);
  });

  it('pitches 45° on slopes, rising towards the ascending side', () => {
    for (const [shape, up] of [['ascending_east', [1, 0]], ['ascending_west', [-1, 0]], ['ascending_north', [0, -1]], ['ascending_south', [0, 1]]] as const) {
      const p = cartPlacement(world({ '0,0,0': shape }), [0.5, 0.5, 0.5], 0, 0);
      expect(Math.abs(p.pitch)).toBeCloseTo(44.93, 1);
      expect(p.origin[1]).toBeCloseTo(0.5625);
      // The cart's long axis (+x after rotY(180 − yaw), rotZ(−pitch)) lies along the slope: 45° up, rising towards the ascending side.
      const pose = Pose.IDENTITY.rotateY(((180 - p.yaw) * Math.PI) / 180).rotateZ((-p.pitch * Math.PI) / 180);
      const d = pose.apply(1, 0, 0);
      expect(Math.abs(d[1])).toBeCloseTo(Math.SQRT1_2, 2);
      expect(Math.abs(d[0] * up[0] + d[2] * up[1])).toBeCloseTo(Math.SQRT1_2, 2);
      expect((d[0] * up[0] + d[2] * up[1]) * d[1]).toBeGreaterThan(0);
    }
  });

  it('turns diagonally in the middle of a curve', () => {
    const p = cartPlacement(world({ '0,0,0': 'south_east' }), [0.5, 0, 0.5], 0, 0);
    expect(((p.yaw % 90) + 90) % 90).toBeCloseTo(45);
    // The cart sits on the curve's arc, moved towards the inside corner.
    close(p.origin, [0.75, 0.0625, 0.75]);
  });

  it('keeps its saved rotation off the rails', () => {
    const p = cartPlacement(world({}), [3.2, 4, 5.7], 37, 12);
    expect(p.onRail).toBe(false);
    expect(p.yaw).toBe(37);
    expect(p.pitch).toBe(12);
    close(p.origin, [3.2, 4, 5.7]);
  });
});

// ---------------------------------------------------------------------------
// Armour stands
// ---------------------------------------------------------------------------

describe('armour stands', () => {
  const options = (o: Partial<StandOptions> = {}): StandOptions => ({ pose: DEFAULT_POSE, small: false, showArms: false, basePlate: true, yaw: 0, ...o });
  const root = (yaw = 0) => Pose.IDENTITY.rotateY(((180 - yaw) * Math.PI) / 180).scale(-1, -1, 1).translate(0, -1.501, 0);

  it('reads Pose with the game defaults for what is missing', () => {
    expect(readStandPose(undefined)).toEqual(DEFAULT_POSE);
    const p = readStandPose({ Head: [10, 20, 30], RightArm: [-90, 0, 0] } as never);
    expect(p.head).toEqual([10, 20, 30]);
    expect(p.rightArm).toEqual([-90, 0, 0]);
    expect(p.leftArm).toEqual(DEFAULT_POSE.leftArm);
  });

  it('draws arms only with ShowArms and the base plate only without NoBasePlate', () => {
    const boxes = (o: StandOptions) => armorStandModel(o).parts.length;
    expect(boxes(options())).toBe(8);
    expect(boxes(options({ showArms: true }))).toBe(10);
    expect(boxes(options({ showArms: true, basePlate: false }))).toBe(9);
  });

  it('puts the neck 1.438 above the feet (small: 0.704) and turns with the entity', () => {
    const p = standPartPoses(options());
    close(partTransform(root(), p.head).apply(0, 0, 0), [0, 1.501 - 1 / 16, 0]);
    const small = standPartPoses(options({ small: true }));
    close(partTransform(root(), small.head).apply(0, 0, 0), [0, 1.501 - 12.75 / 16, 0]);
    // The right arm's pivot is 5 px to the stand's right: facing south (yaw 0) that is west.
    close(partTransform(root(), p.right_arm).apply(0, 0, 0), [-5 / 16, 1.501 - 2 / 16, 0]);
    // Facing west (yaw 90) the right is north.
    close(partTransform(root(90), p.right_arm).apply(0, 0, 0), [0, 1.501 - 2 / 16, -5 / 16]);
  });

  it('a right arm posed at −90° about x points forwards', () => {
    const p = standPartPoses(options({ pose: { ...DEFAULT_POSE, rightArm: [-90, 0, 0] } }));
    const arm = partTransform(root(), p.right_arm);
    const d = sub(arm.apply(0, 10 / 16, 0), arm.apply(0, 0, 0));
    close(d.map((x) => x / Math.hypot(...d)), [0, 0, 1]);
    // Head turned +90° about y looks to the stand's right (west when facing south), as a positive head yaw does.
    const h = standPartPoses(options({ pose: { ...DEFAULT_POSE, head: [0, 90, 0] } }));
    const head = partTransform(root(), h.head);
    const face = sub(head.apply(0, 0, -1), head.apply(0, 0, 0));
    close(face, [-1, 0, 0]);
  });
});

// ---------------------------------------------------------------------------
// Display entities
// ---------------------------------------------------------------------------

describe('display transformation', () => {
  it('reads a row-major matrix', () => {
    const t = readTransformation([2, 0, 0, 1, 0, 3, 0, 2, 0, 0, 4, 3, 0, 0, 0, 1] as never);
    expect(t.translation).toEqual([1, 2, 3]);
    expect(t.linear).toEqual([2, 0, 0, 0, 3, 0, 0, 0, 4]);
  });

  it('composes translation · left rotation · scale · right rotation', () => {
    const s = Math.SQRT1_2;
    const t = readTransformation({
      translation: [1, 0, 0],
      left_rotation: [0, s, 0, s], // 90° about +y
      scale: [2, 1, 1],
      right_rotation: { angle: Math.PI / 2, axis: [0, 0, 1] }, // 90° about +z
    } as never);
    const pose = Pose.IDENTITY.translate(...t.translation).linear(t.linear);
    // (0, 1, 0) → right: (−1, 0, 0) → scale: (−2, 0, 0) → left (y 90°: x → −z): (0, 0, 2) → +T.
    close(pose.apply(0, 1, 0), [1, 0, 2]);
  });

  it('places the display at its position, turned by its rotation (fixed billboard)', () => {
    const e: Entity = { id: 'minecraft:block_display', pos: [5, 6, 7], nbt: { Rotation: [90, 0], transformation: { translation: [0, 0, 1], scale: [1, 1, 1], left_rotation: [0, 0, 0, 1], right_rotation: [0, 0, 0, 1] } } };
    // Yaw 90 turns +z to −x.
    close(displayPose(e).apply(0, 0, 0), [4, 6, 7]);
  });

  it('is the identity when missing or malformed', () => {
    expect(readTransformation(undefined)).toEqual({ linear: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0] });
    expect(readTransformation('nonsense' as never).translation).toEqual([0, 0, 0]);
  });
});

// ---------------------------------------------------------------------------
// The pass: masking and light
// ---------------------------------------------------------------------------

function airVolume(size: Vec3, entities: Entity[]): BlockVolume {
  const cells = new Uint32Array(size[0] * size[1] * size[2]);
  return { origin: [0, 0, 0], size, states: [AIR], cells, regionOf: new Uint16Array(cells.length).fill(NO_REGION), regionNames: [], blockEntities: new Map(), entities, warnings: [] };
}

const unitQuad = (x: number, y: number, z: number): CellQuad => ({
  positions: [x, y, z, x + 0.5, y, z, x + 0.5, y + 0.5, z, x, y + 0.5, z],
  uvs: [0, 0, 1, 0, 1, 1, 0, 1],
  texture: 'minecraft:test',
  layer: SOLID,
  shade: 255,
  color: -1,
  emission: 0,
});

const lookup: TextureLookup = { rect: () => ({ u0: 0, v0: 0, u1: 1, v1: 1 }), layer: () => CUTOUT };

describe('the entity pass', () => {
  const box: EntitySource = {
    name: 'box',
    draw: (e) => (e.id === 'minecraft:box' ? { kind: 'drawn', pieces: [{ quads: [unitQuad(e.pos[0], e.pos[1], e.pos[2])], lightAt: e.pos }] } : undefined),
  };
  const fallback: EntitySource = { name: 'fallback', draw: (e) => ({ kind: 'placeholder', pieces: [{ quads: [unitQuad(e.pos[0], e.pos[1], e.pos[2]), unitQuad(e.pos[0], e.pos[1], e.pos[2])], lightAt: e.pos }] }) };

  it('hides an entity with the cell holding its position, and only that', () => {
    const v = airVolume([4, 4, 4], [
      { id: 'minecraft:box', pos: [1.5, 1.2, 1.5], nbt: {} },
      { id: 'minecraft:box', pos: [2.5, 3.9, 0.1], nbt: {} },
    ]);
    const plan = planEntities(v, [box], fallback);
    expect(plan.meshes.map((m) => m.hiddenBy)).toEqual([cellIndex(v, v.entities[0]!), cellIndex(v, v.entities[1]!)]);
    const mesher = new VolumeMesher(v, [[]], lookup, () => -1, { entities: plan.meshes });
    mesher.light();
    const count = (hidden?: Uint8Array) => {
      const b = mesher.mesh(hidden === undefined ? {} : { hidden });
      return b.layers.reduce((n, l) => n + l.quadCount, 0);
    };
    expect(count()).toBe(2);
    const hidden = new Uint8Array(64);
    hidden[1 + 1 * 4 + 1 * 16] = 1;
    expect(count(hidden)).toBe(1);
    hidden[2 + 0 * 4 + 3 * 16] = 1;
    expect(count(hidden)).toBe(0);
    // Hiding a neighbouring cell doesn't hide it.
    const other = new Uint8Array(64);
    other[2 + 1 * 4 + 1 * 16] = 1;
    expect(count(other)).toBe(2);
  });

  it('clamps an entity outside the volume to the nearest cell', () => {
    const v = airVolume([2, 2, 2], []);
    expect(cellIndex(v, { pos: [-0.3, 5, 1.2] })).toBe(0 + 1 * 2 + 1 * 4);
  });

  it('counts types, and lists what fell back to placeholders', () => {
    const v = airVolume([2, 2, 2], [
      { id: 'minecraft:box', pos: [0.5, 0.5, 0.5], nbt: {} },
      { id: 'minecraft:zombie', pos: [0.5, 0.5, 0.5], nbt: {} },
      { id: 'minecraft:zombie', pos: [1.5, 0.5, 0.5], nbt: {} },
    ]);
    const thrower: EntitySource = { name: 't', draw: (e) => (e.id === 'minecraft:box' ? (() => { throw new Error('boom'); })() : undefined) };
    const plan = planEntities(v, [thrower, box], fallback);
    expect(plan.report.total).toBe(3);
    expect(plan.report.byType).toEqual([{ name: 'minecraft:zombie', count: 2 }, { name: 'minecraft:box', count: 1 }]);
    expect(plan.report.placeholders).toEqual([{ name: 'minecraft:box', count: 1 }, { name: 'minecraft:zombie', count: 2 }].sort((a, b) => b.count - a.count));
    expect(plan.report.problems).toEqual(['minecraft:box: boom']);
  });

  it('lights a piece from its light cell, or from the override', () => {
    const v = airVolume([3, 3, 3], []);
    const meshes: FreeQuads[] = [
      { hiddenBy: 0, lightCell: [1, 1, 1], quads: [unitQuad(1, 1, 1)] },
      { hiddenBy: 0, lightCell: [1, 1, 1], light: [0, 7], quads: [unitQuad(1, 1, 1)] },
    ];
    const mesher = new VolumeMesher(v, [[]], lookup, () => -1, { entities: meshes });
    mesher.light();
    const b = mesher.mesh();
    expect(b.layers[SOLID].quadCount).toBe(2);
  });
});
