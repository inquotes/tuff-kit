/**
 * The placeholder for entities tuff-kit doesn't draw (all mobs, and anything unknown): a box the
 * size of the entity's bounding box (`EntityTypes` sizes; 0.6 × 1.8 for unknown IDs), hatched in
 * slate blue so it can't be mistaken for a block (magenta is for Unknown blocks), with the
 * entity's name in the game's font on a tag floating over it.
 */

import { entityShade, Pose } from '../builtin/boxes.ts';
import type { RgbaImage } from '../atlas/png.ts';
import { CUTOUT, SOLID } from '../mesh/bake.ts';
import type { CellQuad } from '../mesh/sources.ts';
import type { Entity } from '../types.ts';
import { geometricNormal } from './blocks.ts';
import type { EntityKit } from './kit.ts';
import { pathOf } from './nbt.ts';
import { entitySize } from './sizes.ts';
import { addGlyphImages, layoutText, LINE_HEIGHT, lineQuads } from './text.ts';
import type { EntityDrawing, EntitySource } from './types.ts';

export const PLACEHOLDER_TEXTURE = 'tuff-kit:entity/placeholder';

/** Entities the game never draws: nothing to stand in for. */
const NEVER_DRAWN = new Set(['marker', 'interaction', 'area_effect_cloud', 'lightning_bolt']);

/** 16×16: a dark border and light diagonal hatching. */
export function placeholderImage(): RgbaImage {
  const size = 16;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const border = x === 0 || y === 0 || x === size - 1 || y === size - 1;
      const stripe = (x + y) % 6 < 2;
      const [r, g, b] = border ? [46, 58, 80] : stripe ? [150, 168, 196] : [190, 204, 224];
      pixels.set([r, g, b, 255], (y * size + x) * 4);
    }
  }
  return { width: size, height: size, pixels };
}

/** The label: the ID's path for the game's own entities, the whole ID otherwise. */
export function placeholderLabel(id: string): string {
  return id.startsWith('minecraft:') ? pathOf(id) : id;
}

export function placeholderSource(kit: EntityKit): EntitySource {
  return {
    name: 'placeholder',
    draw(entity: Entity, scene): EntityDrawing {
      if (entity.id.startsWith('minecraft:') && NEVER_DRAWN.has(pathOf(entity.id))) return { kind: 'invisible' };
      const size = entitySize(entity.id);
      const width = Math.max(size.width, 0.25);
      const height = Math.max(size.height, 0.25);
      scene.images.add(PLACEHOLDER_TEXTURE, placeholderImage);
      const quads = placeholderBox(entity.pos[0], entity.pos[1], entity.pos[2], width, height);
      const line = layoutText(placeholderLabel(entity.id), kit.font);
      addGlyphImages([line], scene.images);
      labelQuads(line, entity.pos[0], entity.pos[1], entity.pos[2], width, height, quads);
      return { kind: 'placeholder', pieces: [{ quads, lightAt: [entity.pos[0], entity.pos[1] + size.eye, entity.pos[2]] }] };
    },
  };
}

/** The box: bottom centre at (x, y, z), entity-shaded faces. */
export function placeholderBox(x: number, y: number, z: number, width: number, height: number): CellQuad[] {
  const x0 = x - width / 2, x1 = x + width / 2;
  const z0 = z - width / 2, z1 = z + width / 2;
  const y0 = y, y1 = y + height;
  const faces: [number[], [number, number, number]][] = [
    [[x0, y0, z1, x1, y0, z1, x1, y0, z0, x0, y0, z0], [0, -1, 0]],
    [[x0, y1, z0, x1, y1, z0, x1, y1, z1, x0, y1, z1], [0, 1, 0]],
    [[x1, y1, z0, x1, y0, z0, x0, y0, z0, x0, y1, z0], [0, 0, -1]],
    [[x0, y1, z1, x0, y0, z1, x1, y0, z1, x1, y1, z1], [0, 0, 1]],
    [[x0, y1, z0, x0, y0, z0, x0, y0, z1, x0, y1, z1], [-1, 0, 0]],
    [[x1, y1, z1, x1, y0, z1, x1, y0, z0, x1, y1, z0], [1, 0, 0]],
  ];
  return faces.map(([positions, n]) => ({
    positions: facing(positions, n),
    uvs: [0, 0, 0, 1, 1, 1, 1, 0],
    texture: PLACEHOLDER_TEXTURE,
    layer: SOLID,
    shade: entityShade(n[0], n[1], n[2]),
    color: -1,
    emission: 0,
  }));
}

/** The quad's corners in counter-clockwise order seen from the side `n` points to. */
function facing(positions: number[], n: readonly [number, number, number]): number[] {
  const normal = geometricNormal(positions, 0);
  if (normal === undefined || normal[0] * n[0] + normal[1] * n[1] + normal[2] * n[2] > 0) return positions;
  return [...positions.slice(0, 3), ...positions.slice(9, 12), ...positions.slice(6, 9), ...positions.slice(3, 6)];
}

/** Label text size: blocks per font pixel (a capital is 7 px, so about 0.22 blocks; a name tag's size). */
const LABEL_SCALE = 1 / 32;
/** Space around the text on the tag, in font pixels. */
const LABEL_PAD = 2;
/** The tag's colour (multiplies the placeholder hatching) and the gap between box and tag. */
const TAG_COLOR = 0x3a4660;
const TAG_GAP = 0.15;

/**
 * The label: a tag floating over the box, like a name tag, wide enough for the text whatever the
 * box's width (a zombie is 0.6 wide), with the name on its four sides and its top in white, full
 * bright, so it reads from every built-in View and in the dark.
 */
function labelQuads(line: ReturnType<typeof layoutText>, x: number, y: number, z: number, width: number, height: number, out: CellQuad[]): void {
  if (line.width === 0) return;
  const tagWidth = Math.max(width, (line.width + 2 * LABEL_PAD) * LABEL_SCALE);
  const tagHeight = (LINE_HEIGHT + LABEL_PAD) * LABEL_SCALE;
  const bottom = y + height + TAG_GAP;
  for (const quad of placeholderBox(x, bottom, z, tagWidth, tagHeight)) out.push({ ...quad, color: TAG_COLOR, emission: 15 });
  const gap = 0.004;
  const style = { color: 0xffffff, layer: CUTOUT, shade: 255, emission: 15 } as const;
  const middle = bottom + tagHeight / 2;
  for (const turn of [0, 90, 180, 270]) {
    const pose = Pose.IDENTITY.translate(x, middle, z)
      .rotateY((turn * Math.PI) / 180)
      .translate(0, 0, tagWidth / 2 + gap)
      .scale(LABEL_SCALE, -LABEL_SCALE, LABEL_SCALE)
      .translate(-line.width / 2, -4, 0);
    lineQuads(line, 0, 0, pose, style, out);
  }
  const top = Pose.IDENTITY.translate(x, bottom + tagHeight + gap, z)
    .rotateX(-Math.PI / 2)
    .scale(LABEL_SCALE, -LABEL_SCALE, LABEL_SCALE)
    .translate(-line.width / 2, -4, 0);
  lineQuads(line, 0, 0, top, style, out);
}
