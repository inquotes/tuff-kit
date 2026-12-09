import { describe, expect, it } from 'vitest';
import { CUTOUT, SOLID } from '../mesh/bake.ts';
import type { CellQuad } from '../mesh/sources.ts';
import { areaLayer, bakeEntityModel, boxFaceUvs, entityShade, Pose, type EntityModel } from './boxes.ts';

const round = (v: number) => Math.round(v * 1e4) / 1e4 + 0;
const corners = (q: CellQuad) => [0, 1, 2, 3].map((i) => [q.positions[i * 3]!, q.positions[i * 3 + 1]!, q.positions[i * 3 + 2]!].map(round));
const uvs = (q: CellQuad) => [0, 1, 2, 3].map((i) => [q.uvs[i * 2]!, q.uvs[i * 2 + 1]!].map(round));

/** The quad's outward normal from its winding (counter-clockwise from the front). */
function normalOf(q: CellQuad): number[] {
  const p = corners(q);
  const a = p[1]!.map((v, k) => v - p[0]![k]!);
  const b = p[2]!.map((v, k) => v - p[0]![k]!);
  const n = [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
  const l = Math.hypot(...n);
  return n.map((v) => round(v / l));
}

/** The quad whose winding normal is `n`. */
function facing(quads: CellQuad[], n: number[]): CellQuad {
  const found = quads.filter((q) => normalOf(q).every((v, k) => v === n[k]));
  expect(found).toHaveLength(1);
  return found[0]!;
}

/** A pixel-wise bounding box of a quad's UVs on a sheet. */
function uvBox(q: CellQuad, w: number, h: number): number[] {
  const u = [0, 1, 2, 3].map((i) => round(q.uvs[i * 2]! * w));
  const v = [0, 1, 2, 3].map((i) => round(q.uvs[i * 2 + 1]! * h));
  return [Math.min(...u), Math.min(...v), Math.max(...u), Math.max(...v)];
}

const one = (box: EntityModel['parts'][number]['boxes']): EntityModel => ({ sheet: [64, 32], parts: [{ boxes: box! }] });
const opts = { texture: 'minecraft:entity/test', renderType: 'solid' } as const;

const UP = [0, 1, 0];
const DOWN = [0, -1, 0];
const NORTH = [0, 0, -1];
const SOUTH = [0, 0, 1];
const WEST = [-1, 0, 0];
const EAST = [1, 0, 0];

describe('box UV layout', () => {
  it('lays the net out as down/up on top, west/north/east/south below', () => {
    // Texture offset (10, 20), size 4×5×6.
    expect(boxFaceUvs(10, 20, 4, 5, 6)).toEqual([
      [16, 20, 20, 26], // down
      [20, 26, 24, 20], // up
      [16, 26, 20, 31], // north
      [26, 26, 30, 31], // south
      [10, 26, 16, 31], // west
      [20, 26, 26, 31], // east
    ]);
  });

  it('maps each face of a box to its area of the net, in block units', () => {
    const quads = bakeEntityModel(one([{ uv: [10, 2], from: [0, 0, 0], size: [4, 5, 6] }]), Pose.IDENTITY, opts);
    expect(quads).toHaveLength(6);
    expect(uvBox(facing(quads, DOWN), 64, 32)).toEqual([16, 2, 20, 8]);
    expect(uvBox(facing(quads, UP), 64, 32)).toEqual([20, 2, 24, 8]);
    expect(uvBox(facing(quads, WEST), 64, 32)).toEqual([10, 8, 16, 13]);
    expect(uvBox(facing(quads, NORTH), 64, 32)).toEqual([16, 8, 20, 13]);
    expect(uvBox(facing(quads, EAST), 64, 32)).toEqual([20, 8, 26, 13]);
    expect(uvBox(facing(quads, SOUTH), 64, 32)).toEqual([26, 8, 30, 13]);
    // Positions are pixels / 16.
    const xs = quads.flatMap((q) => corners(q).map((c) => c[0]!));
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([0, 0.25]);
  });

  it('orients each face as ModelPart.Polygon does: vertex 0 takes (u2, v1)', () => {
    const quads = bakeEntityModel(one([{ uv: [0, 0], from: [0, 0, 0], size: [16, 16, 16] }]), Pose.IDENTITY, opts);
    // North face (z = 0): the game's vertex order is (x1,y0), (x0,y0), (x0,y1), (x1,y1) with
    // UVs (u2,v1), (u1,v1), (u1,v2), (u2,v2): low v at low y and u growing with x, so in a y-up
    // model the area shows turned half a turn (the entity space it was made for is y-down).
    const north = facing(quads, NORTH);
    const at = (x: number, y: number) => uvs(north)[corners(north).findIndex((c) => c[0] === x && c[1] === y)]!;
    expect(at(1, 0)).toEqual([32 / 64, 16 / 32]);
    expect(at(0, 0)).toEqual([16 / 64, 16 / 32]);
    expect(at(0, 1)).toEqual([16 / 64, 32 / 32]);
    expect(at(1, 1)).toEqual([32 / 64, 32 / 32]);
  });

  it('skips the zero-area faces of a flat box and draws only the listed faces', () => {
    const flat = bakeEntityModel(one([{ uv: [0, 0], from: [0, 0, 0], size: [14, 0, 14] }]), Pose.IDENTITY, opts);
    expect(flat.map(normalOf)).toEqual([DOWN, UP]);
    const listed = bakeEntityModel(one([{ uv: [0, 0], from: [0, 0, 0], size: [4, 4, 4], faces: ['north', 'east'] }]), Pose.IDENTITY, opts);
    expect(listed.map(normalOf)).toEqual([NORTH, EAST]);
  });

  it('grows an inflated box without moving its texture', () => {
    const plain = bakeEntityModel(one([{ uv: [0, 0], from: [0, 0, 0], size: [8, 8, 8] }]), Pose.IDENTITY, opts);
    const grown = bakeEntityModel(one([{ uv: [0, 0], from: [0, 0, 0], size: [8, 8, 8], inflate: 1 }]), Pose.IDENTITY, opts);
    const xs = grown.flatMap((q) => corners(q).map((c) => c[0]!));
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([round(-1 / 16), round(9 / 16)]);
    expect(grown.map((q) => uvBox(q, 64, 32))).toEqual(plain.map((q) => uvBox(q, 64, 32)));
  });

  it('mirrors: swaps x so the west face takes the east area and the net reads backwards', () => {
    const plain = bakeEntityModel(one([{ uv: [0, 0], from: [0, 0, 0], size: [4, 5, 6] }]), Pose.IDENTITY, opts);
    const mirrored = bakeEntityModel(one([{ uv: [0, 0], from: [0, 0, 0], size: [4, 5, 6], mirror: true }]), Pose.IDENTITY, opts);
    // The net's "west" area (u 0–6) now lands on the east side and vice versa.
    expect(uvBox(facing(mirrored, EAST), 64, 32)).toEqual(uvBox(facing(plain, WEST), 64, 32));
    expect(uvBox(facing(mirrored, WEST), 64, 32)).toEqual(uvBox(facing(plain, EAST), 64, 32));
    // On the north face, u runs the other way across x.
    const uAtX = (q: CellQuad, x: number) => uvs(q)[corners(q).findIndex((c) => c[0] === x && c[1] === 0)]![0];
    expect(uAtX(facing(plain, NORTH), 0)).toBe(round(6 / 64));
    expect(uAtX(facing(mirrored, NORTH), 0)).toBe(round(10 / 64));
  });
});

describe('parts and poses', () => {
  it('turns a part about its pivot, z·y·x', () => {
    // A 2×2×2 box at the pivot's +x side, turned 90° about y: +x goes to -z.
    const model: EntityModel = { sheet: [16, 16], parts: [{ offset: [8, 0, 8], rotation: [0, Math.PI / 2, 0], boxes: [{ uv: [0, 0], from: [0, 0, 0], size: [2, 2, 2] }] }] };
    const points = bakeEntityModel(model, Pose.IDENTITY, opts).flatMap(corners);
    const range = (k: number) => [Math.min(...points.map((p) => p[k]!)), Math.max(...points.map((p) => p[k]!))];
    expect(range(0)).toEqual([0.5, round(10 / 16)]);
    expect(range(2)).toEqual([round(6 / 16), 0.5]);
  });

  it('applies children in their parent frame', () => {
    const model: EntityModel = {
      sheet: [16, 16],
      parts: [{ offset: [8, 12, 8], children: [{ offset: [-8, -12, -8], boxes: [{ uv: [0, 0], from: [4, 4, 4], size: [8, 2, 8] }] }] }],
    };
    const ys = bakeEntityModel(model, Pose.IDENTITY, opts).flatMap((q) => corners(q).map((c) => c[1]!));
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([0.25, round(6 / 16)]);
  });

  it('post-multiplies like a PoseStack and keeps quarter turns exact', () => {
    const pose = Pose.IDENTITY.translate(0.5, 0, 0.5).rotateY(Math.PI / 2);
    expect(pose.apply(1, 0, 0)).toEqual([0.5, 0, -0.5]);
    expect(pose.m).toEqual([0, 0, 1, 0.5, 0, 1, 0, 0, -1, 0, 0, 0.5]);
    expect(Pose.IDENTITY.rotateYAround(Math.PI, 0.5, 0, 0.5).apply(0, 0, 0)).toEqual([1, 0, 1]);
  });

  it('keeps faces pointing outwards under a negative scale and shades them by their final normal', () => {
    // scale(1,-1,-1) is a half turn about x: the model's down face ends up on top.
    const quads = bakeEntityModel(one([{ uv: [0, 0], from: [0, 0, 0], size: [16, 16, 16] }]), Pose.IDENTITY.translate(0, 1, 1).scale(1, -1, -1), opts);
    expect(quads).toHaveLength(6);
    const top = facing(quads, UP);
    expect(top.shade).toBe(255);
    expect(uvBox(top, 64, 32)).toEqual([16, 0, 32, 16]); // the net's "down" area
    expect(facing(quads, DOWN).shade).toBe(102);
  });
});

describe('entity shade', () => {
  it('lights by the two level lights: up 255, down 102, north/south 189, west/east 127', () => {
    expect(entityShade(0, 1, 0)).toBe(255);
    expect(entityShade(0, -1, 0)).toBe(102);
    expect(entityShade(0, 0, -1)).toBe(189);
    expect(entityShade(0, 0, 1)).toBe(189);
    expect(entityShade(-1, 0, 0)).toBe(127);
    expect(entityShade(1, 0, 0)).toBe(127);
  });
});

describe('render types and layers', () => {
  const image = { width: 2, height: 1, pixels: new Uint8Array([0, 0, 0, 255, 0, 0, 0, 0]) };

  it('reads the layer from the pixels under a face', () => {
    expect(areaLayer(image, 0, 0, 0.5, 1)).toBe(SOLID);
    expect(areaLayer(image, 0, 0, 1, 1)).toBe(CUTOUT);
  });

  it('draws both sides of cutout boxes with the same shade, one side of the others', () => {
    const model = one([{ uv: [0, 0], from: [0, 0, 0], size: [1, 1, 1] }]);
    expect(bakeEntityModel(model, Pose.IDENTITY, { ...opts, renderType: 'cutout-cull' })).toHaveLength(6);
    const both = bakeEntityModel(model, Pose.IDENTITY, { ...opts, renderType: 'cutout' });
    expect(both).toHaveLength(12);
    expect(normalOf(both[1]!)).toEqual(normalOf(both[0]!).map((v) => -v + 0));
    expect(both[1]!.shade).toBe(both[0]!.shade);
    expect(both.every((q) => q.layer === CUTOUT)).toBe(true);
    expect(bakeEntityModel(model, Pose.IDENTITY, { ...opts, renderType: 'solid' }).every((q) => q.layer === SOLID)).toBe(true);
  });
});
