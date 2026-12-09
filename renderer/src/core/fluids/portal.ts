/**
 * End portal and end gateway surfaces (`TheEndPortalRenderer`, `TheEndGatewayRenderer`): faces
 * of a box drawn with the layered starfield effect rather than a texture, so they leave the
 * mesher as their own list of quads (`PortalBuffers`) for a dedicated material.
 *
 * - End portal: the box from y 0.375 to 0.75 (`TRANSFORMATION`: translate 0.375, scale 0.375),
 *   only its up and down faces (`TheEndPortalBlockEntity.shouldRenderFace`: the y axis), 15
 *   layers (`PORTAL_LAYERS` of the `end_portal` pipeline).
 * - End gateway: the full cube, each face unless the neighbour hides it (`Block.shouldRenderFace`),
 *   16 layers. Its beacon-like beam is not drawn.
 */

import type { CellQuad, QuadSink } from '../mesh/sources.ts';

export const END_PORTAL_LAYERS = 15;
export const END_GATEWAY_LAYERS = 16;

/** The portal quads of a mesh, in volume cells like the layer buffers; two triangles (0, 1, 2), (0, 2, 3) per quad. */
export interface PortalBuffers {
  readonly quadCount: number;
  /** 4 corners × (x, y, z) per quad. */
  readonly positions: Float32Array;
  /** Effect layers per vertex (15: end portal, 16: end gateway). */
  readonly layers: Uint8Array;
  readonly indices: Uint32Array;
}

/** Growable portal quad list. */
export class PortalWriter {
  quadCount = 0;
  private positions = new Float32Array(64 * 12);
  private layers = new Uint8Array(64 * 4);

  /** Adds a quad whose corners are `positions` (block units) offset by (x, y, z). */
  add(positions: ArrayLike<number>, x: number, y: number, z: number, layers: number): void {
    if (this.quadCount * 12 === this.positions.length) {
      const grown = new Float32Array(this.positions.length * 2);
      grown.set(this.positions);
      this.positions = grown;
      const grownLayers = new Uint8Array(this.layers.length * 2);
      grownLayers.set(this.layers);
      this.layers = grownLayers;
    }
    const k = this.quadCount++;
    for (let v = 0; v < 4; v++) {
      this.positions[k * 12 + v * 3] = x + positions[v * 3]!;
      this.positions[k * 12 + v * 3 + 1] = y + positions[v * 3 + 1]!;
      this.positions[k * 12 + v * 3 + 2] = z + positions[v * 3 + 2]!;
    }
    this.layers.fill(layers, k * 4, k * 4 + 4);
  }

  finish(): PortalBuffers {
    const n = this.quadCount;
    const indices = new Uint32Array(n * 6);
    for (let q = 0, v = 0, i = 0; q < n; q++, v += 4, i += 6) {
      indices.set([v, v + 1, v + 2, v, v + 2, v + 3], i);
    }
    return { quadCount: n, positions: this.positions.slice(0, n * 12), layers: this.layers.slice(0, n * 4), indices };
  }
}

/** Face corners of the box (x0..x1, y0..y1, z0..z1) per direction, counter-clockwise from outside (the game's `FaceInfo`). */
function faceCorners(dir: number, y0: number, y1: number): number[] {
  switch (dir) {
    case 0:
      return [0, y0, 1, 0, y0, 0, 1, y0, 0, 1, y0, 1];
    case 1:
      return [0, y1, 0, 0, y1, 1, 1, y1, 1, 1, y1, 0];
    case 2:
      return [1, y1, 0, 1, y0, 0, 0, y0, 0, 0, y1, 0];
    case 3:
      return [0, y1, 1, 0, y0, 1, 1, y0, 1, 1, y1, 1];
    case 4:
      return [0, y1, 0, 0, y0, 0, 0, y0, 1, 0, y1, 1];
    default:
      return [1, y1, 1, 1, y0, 1, 1, y0, 0, 1, y1, 0];
  }
}

const NO_UVS = [0, 0, 0, 0, 0, 0, 0, 0];

function portalQuad(dir: number, y0: number, y1: number, layers: number): CellQuad {
  return { positions: faceCorners(dir, y0, y1), uvs: NO_UVS, texture: '', layer: 0, shade: 255, color: -1, emission: 15, portal: layers };
}

const END_PORTAL_QUADS = [portalQuad(0, 0.375, 0.75, END_PORTAL_LAYERS), portalQuad(1, 0.375, 0.75, END_PORTAL_LAYERS)];
const END_GATEWAY_QUADS = [0, 1, 2, 3, 4, 5].map((dir) => portalQuad(dir, 0, 1, END_GATEWAY_LAYERS));
const OFFSETS: readonly (readonly [number, number, number])[] = [
  [0, -1, 0],
  [0, 1, 0],
  [0, 0, -1],
  [0, 0, 1],
  [-1, 0, 0],
  [1, 0, 0],
];

export function emitEndPortal(out: QuadSink): void {
  for (const quad of END_PORTAL_QUADS) out.quad(quad);
}

/** `hides(dx, dy, dz, side)`: whether the block at the offset covers its whole `side`. */
export function emitEndGateway(hides: (dx: number, dy: number, dz: number, side: number) => boolean, out: QuadSink): void {
  for (let dir = 0; dir < 6; dir++) {
    const [dx, dy, dz] = OFFSETS[dir]!;
    if (!hides(dx, dy, dz, dir ^ 1)) out.quad(END_GATEWAY_QUADS[dir]!);
  }
}
