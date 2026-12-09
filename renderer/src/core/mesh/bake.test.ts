import { describe, expect, it } from 'vitest';
import type { Direction, ModelElement, ModelFace, ResolvedModel } from '../types.ts';
import { bakeModel, CUTOUT, faceUvs, QUAD_FLOATS, SOLID, TRANSLUCENT, type BakedModel, type TextureLookup } from './bake.ts';
import { dirOf, DIRECTION_NAMES } from './directions.ts';
import { apply } from './matrix.ts';
import { elementMatrix, placementMatrix, rotateDirection, uvLockMatrix } from './rotation.ts';

/** Atlas = the identity: sprite UVs come out unchanged. Layers by texture name. */
const textures: TextureLookup = {
  rect: () => ({ u0: 0, v0: 0, u1: 1, v1: 1 }),
  layer: (id) => (id.endsWith('glass') ? CUTOUT : id.endsWith('ice') ? TRANSLUCENT : SOLID),
};

function face(dir: Direction, extra: Partial<ModelFace> = {}): ModelFace {
  return { texture: 'minecraft:block/t', uv: [0, 0, 16, 16], rotation: 0, cullface: dir, tintIndex: -1, ...extra };
}

function cube(faces: Partial<Record<Direction, ModelFace>>, from: [number, number, number] = [0, 0, 0], to: [number, number, number] = [16, 16, 16]): ResolvedModel {
  const element: ModelElement = { from, to, rotation: undefined, shade: true, lightEmission: 0, faces };
  return { id: 'test', elements: [element], ambientOcclusion: true, textures: {} };
}

function allFaces(): Partial<Record<Direction, ModelFace>> {
  return Object.fromEntries(DIRECTION_NAMES.map((d) => [d, face(d)]));
}

const corners = (baked: BakedModel, q: number) =>
  [0, 1, 2, 3].map((v) => [...baked.geometry.subarray(q * QUAD_FLOATS + v * 3, q * QUAD_FLOATS + v * 3 + 3)].map(round));
const uvsOf = (baked: BakedModel, q: number) =>
  [0, 1, 2, 3].map((v) => [...baked.geometry.subarray(q * QUAD_FLOATS + 12 + v * 2, q * QUAD_FLOATS + 14 + v * 2)].map(round));
const round = (v: number) => Math.round(v * 1e5) / 1e5 + 0;

describe('element rotation', () => {
  it('turns counter-clockwise about +axis for a positive single-axis angle', () => {
    const m = elementMatrix({ origin: [8, 8, 8], axis: 'y', angle: 90, rescale: false });
    // +x → -z (counter-clockwise seen from above +y).
    expect(apply(m, 1, 0, 0).map(round)).toEqual([0, 0, -1]);
    expect(apply(elementMatrix({ origin: [8, 8, 8], axis: 'x', angle: 90, rescale: false }), 0, 1, 0).map(round)).toEqual([0, 0, 1]);
    expect(apply(elementMatrix({ origin: [8, 8, 8], axis: 'z', angle: 90, rescale: false }), 1, 0, 0).map(round)).toEqual([0, 1, 0]);
  });

  it('applies the x/y/z form as Rz·Ry·Rx (x first)', () => {
    const m = elementMatrix({ origin: [8, 8, 8], x: 90, y: 90, z: 0, rescale: false });
    // Rx(90): +y → +z, then Ry(90): +z → +x.
    expect(apply(m, 0, 1, 0).map(round)).toEqual([1, 0, 0]);
    const n = elementMatrix({ origin: [8, 8, 8], x: 0, y: 90, z: 90, rescale: false });
    // Ry(90): +x → -z; Rz(90) leaves -z.
    expect(apply(n, 1, 0, 0).map(round)).toEqual([0, 0, -1]);
  });

  it('rescales each local axis by 1 / its largest rotated component', () => {
    const m = elementMatrix({ origin: [8, 8, 8], axis: 'y', angle: 45, rescale: true });
    // A unit x step becomes a full diagonal step: (cos, 0, -sin) × √2.
    expect(apply(m, 1, 0, 0).map(round)).toEqual([1, 0, -1]);
    expect(apply(m, 0, 1, 0).map(round)).toEqual([0, 1, 0]);
    const r = elementMatrix({ origin: [8, 8, 8], axis: 'z', angle: 22.5, rescale: true });
    expect(round(apply(r, 1, 0, 0)[0])).toBe(1);
    expect(round(apply(r, 1, 0, 0)[1])).toBe(round(Math.tan(Math.PI / 8)));
    // No rescale for a zero angle.
    expect(elementMatrix({ origin: [8, 8, 8], axis: 'y', angle: 0, rescale: true })).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  });

  it('bakes a rescaled 45° cross plane from corner to corner', () => {
    const element: ModelElement = {
      from: [0.8, 0, 8],
      to: [15.2, 16, 8],
      rotation: { origin: [8, 8, 8], axis: 'y', angle: 45, rescale: true },
      shade: true,
      lightEmission: 0,
      faces: { north: face('north', { cullface: undefined }) },
    };
    const baked = bakeModel({ id: 'x', elements: [element], ambientOcclusion: true, textures: {} }, { x: 0, y: 0, z: 0, uvlock: false }, textures);
    expect(baked.quadCount).toBe(1);
    // North face corners: (to.x, top), (to.x, bottom), (from.x, bottom), (from.x, top).
    expect(corners(baked, 0)).toEqual([
      [0.95, 1, 0.05],
      [0.95, 0, 0.05],
      [0.05, 0, 0.95],
      [0.05, 1, 0.95],
    ]);
  });
});

describe('face UVs', () => {
  const rect = { u0: 0, v0: 0, u1: 1, v1: 1 };
  it('assigns uv corners (u1,v1) (u1,v2) (u2,v2) (u2,v1) to the four vertices', () => {
    expect(faceUvs({ uv: [0, 0, 16, 16], rotation: 0 }, undefined, rect)).toEqual([0, 0, 0, 1, 1, 1, 1, 0]);
    expect(faceUvs({ uv: [4, 2, 12, 6], rotation: 0 }, undefined, rect)).toEqual([0.25, 0.125, 0.25, 0.375, 0.75, 0.375, 0.75, 0.125]);
  });

  it('keeps flipped rectangles flipped', () => {
    expect(faceUvs({ uv: [16, 0, 0, 16], rotation: 0 }, undefined, rect)).toEqual([1, 0, 1, 1, 0, 1, 0, 0]);
    expect(faceUvs({ uv: [0, 16, 16, 0], rotation: 0 }, undefined, rect)).toEqual([0, 1, 0, 0, 1, 0, 1, 1]);
  });

  it('rotates by shifting the corner each vertex takes', () => {
    // rotation 90: vertex 0 takes corner 1, …: the texture turns clockwise on the face.
    expect(faceUvs({ uv: [0, 0, 16, 16], rotation: 90 }, undefined, rect)).toEqual([0, 1, 1, 1, 1, 0, 0, 0]);
    expect(faceUvs({ uv: [0, 0, 16, 16], rotation: 180 }, undefined, rect)).toEqual([1, 1, 1, 0, 0, 0, 0, 1]);
    expect(faceUvs({ uv: [0, 0, 16, 16], rotation: 270 }, undefined, rect)).toEqual([1, 0, 0, 0, 0, 1, 1, 1]);
  });

  it('maps sprite UVs into the atlas rectangle', () => {
    expect(faceUvs({ uv: [0, 0, 16, 16], rotation: 0 }, undefined, { u0: 0.5, v0: 0.25, u1: 0.75, v1: 0.5 })).toEqual([0.5, 0.25, 0.5, 0.5, 0.75, 0.5, 0.75, 0.25]);
  });
});

describe('placement rotation', () => {
  it('turns north to east for y: 90 and up to north for x: 90', () => {
    expect(rotateDirection(placementMatrix({ x: 0, y: 90, z: 0 }), dirOf('north'))).toBe(dirOf('east'));
    expect(rotateDirection(placementMatrix({ x: 0, y: 180, z: 0 }), dirOf('north'))).toBe(dirOf('south'));
    expect(rotateDirection(placementMatrix({ x: 0, y: 270, z: 0 }), dirOf('north'))).toBe(dirOf('west'));
    expect(rotateDirection(placementMatrix({ x: 90, y: 0, z: 0 }), dirOf('up'))).toBe(dirOf('north'));
    expect(rotateDirection(placementMatrix({ x: 180, y: 0, z: 0 }), dirOf('up'))).toBe(dirOf('down'));
  });

  it('rotates x first, then y', () => {
    // up → north (x: 90) → east (y: 90).
    expect(rotateDirection(placementMatrix({ x: 90, y: 90, z: 0 }), dirOf('up'))).toBe(dirOf('east'));
    // y first would leave up as up, then x: 90 → north.
  });

  it('moves geometry, facing and cullface together', () => {
    const baked = bakeModel(cube({ north: face('north') }, [0, 0, 0], [16, 16, 2]), { x: 0, y: 90, z: 0, uvlock: false }, textures);
    expect(baked.face[0]).toBe(dirOf('east'));
    expect(baked.cull[0]).toBe(dirOf('east'));
    for (const [x] of corners(baked, 0)) expect(x).toBe(1);
    const up = bakeModel(cube({ up: face('up') }, [0, 0, 0], [16, 8, 16]), { x: 90, y: 0, z: 0, uvlock: false }, textures);
    expect(up.face[0]).toBe(dirOf('north'));
    expect(up.cull[0]).toBe(dirOf('north'));
    // The top of a bottom slab, x: 90 → the slab now fills the south half and this face is at z = 0.5.
    for (const [, , z] of corners(up, 0)) expect(z).toBe(0.5);
  });

  it('turns a bottom slab upside down with x: 180', () => {
    const baked = bakeModel(cube(allFaces(), [0, 0, 0], [16, 8, 16]), { x: 180, y: 0, z: 0, uvlock: false }, textures);
    const ys = new Set<number>();
    for (let q = 0; q < baked.quadCount; q++) for (const [, y] of corners(baked, q)) ys.add(y!);
    expect([...ys].sort()).toEqual([0.5, 1]);
  });
});

describe('uvlock', () => {
  it('is the identity without rotation', () => {
    expect(uvLockMatrix(placementMatrix({ x: 0, y: 0, z: 0 }), dirOf('up'))).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  });

  // With uvlock, a full face's texture stays aligned with the world: each world corner keeps the
  // UV the unrotated model gives the face on that world side at that corner.
  const turns = [0, 90, 180, 270];
  for (const x of turns) {
    for (const y of turns) {
      it(`keeps full-face textures fixed in the world at x: ${x}, y: ${y}`, () => {
        const plain = bakeModel(cube(allFaces()), { x: 0, y: 0, z: 0, uvlock: false }, textures);
        const locked = bakeModel(cube(allFaces()), { x, y, z: 0, uvlock: true }, textures);
        const reference = new Map<string, number[]>();
        for (let q = 0; q < plain.quadCount; q++) {
          corners(plain, q).forEach((c, v) => reference.set(`${plain.face[q]}:${c.join(',')}`, uvsOf(plain, q)[v]!));
        }
        for (let q = 0; q < locked.quadCount; q++) {
          corners(locked, q).forEach((c, v) => {
            expect(uvsOf(locked, q)[v], `face ${DIRECTION_NAMES[locked.face[q]!]} corner ${c.join(',')}`).toEqual(reference.get(`${locked.face[q]}:${c.join(',')}`));
          });
        }
      });
    }
  }

  it('turns the top texture with the block when uvlock is off', () => {
    const baked = bakeModel(cube({ up: face('up') }), { x: 0, y: 90, z: 0, uvlock: false }, textures);
    // Corner 0 of the up face is (minX, minZ) before rotating; y: 90 takes it, with UV (0, 0), to (maxX, minZ).
    const at = corners(baked, 0).findIndex((c) => c.join() === '1,1,0');
    expect(uvsOf(baked, 0)[at]).toEqual([0, 0]);
  });
});

describe('winding (FaceBakery.recalculateWinding)', () => {
  it('reorders rotated corners into the canonical order of the new facing, UVs along', () => {
    const baked = bakeModel(cube({ up: face('up') }), { x: 0, y: 90, z: 0, uvlock: false }, textures);
    // Up: (min x, min z), (min x, max z), (max x, max z), (max x, min z).
    expect(corners(baked, 0)).toEqual([[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]]);
    // (x, z) → (1 − z, x): the UV (0, 0) corner ends at (max x, min z), the last corner.
    expect(uvsOf(baked, 0)).toEqual([[0, 1], [1, 1], [1, 0], [0, 0]]);
  });

  it('leaves quads of rotated elements in their rotated order', () => {
    const element: ModelElement = {
      from: [0, 0, 8],
      to: [16, 16, 8],
      rotation: { origin: [8, 8, 8], axis: 'y', angle: 45, rescale: false },
      shade: true,
      lightEmission: 0,
      faces: { north: face('north') },
    } as ModelElement;
    const plain = bakeModel({ id: 'x', elements: [{ ...element, rotation: undefined }], ambientOcclusion: true, textures: {} }, { x: 0, y: 90, z: 0, uvlock: false }, textures);
    const rotated = bakeModel({ id: 'x', elements: [element], ambientOcclusion: true, textures: {} }, { x: 0, y: 0, z: 0, uvlock: false }, textures);
    // Unrotated element at y: 90 faces east: rewound to east's order, top-south corner first.
    expect(corners(plain, 0)[0]).toEqual([0.5, 1, 1]);
    // The 45° element keeps north's corner order (top, max x first), turned about y.
    expect(corners(rotated, 0)[0]![1]).toBe(1);
    expect(corners(rotated, 0)[1]![1]).toBe(0);
  });
});

describe('faces', () => {
  it('drops the faces of a flat element that have no area', () => {
    const element: ModelElement = { from: [0, 0, 8], to: [16, 16, 8], rotation: undefined, shade: true, lightEmission: 3, faces: allFaces() };
    const baked = bakeModel({ id: 'x', elements: [element], ambientOcclusion: true, textures: {} }, { x: 0, y: 0, z: 0, uvlock: false }, textures);
    expect([...baked.face].map((d) => DIRECTION_NAMES[d])).toEqual(['north', 'south']);
    expect([...baked.emission]).toEqual([3, 3]);
  });

  it('takes the layer from the texture area, or translucent when forced', () => {
    const baked = bakeModel(
      cube({ up: face('up', { texture: 'minecraft:block/glass' }), down: face('down', { forceTranslucent: true }), north: face('north') }),
      { x: 0, y: 0, z: 0, uvlock: false },
      textures,
    );
    expect([...baked.layer]).toEqual([CUTOUT, TRANSLUCENT, SOLID]);
  });

  it('shades by the facing direction unless overridden', () => {
    const element: ModelElement = {
      from: [0, 0, 0],
      to: [16, 16, 16],
      rotation: undefined,
      shade: true,
      shadeDirectionOverride: 'up',
      lightEmission: 0,
      faces: { west: face('west') },
    };
    const baked = bakeModel({ id: 'x', elements: [element], ambientOcclusion: true, textures: {} }, { x: 0, y: 0, z: 0, uvlock: false }, textures);
    expect(baked.face[0]).toBe(dirOf('west'));
    expect(baked.shadeDir[0]).toBe(dirOf('up'));
  });
});
