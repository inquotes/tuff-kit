/**
 * Display entities (`DisplayRenderer`): block, item and text displays, placed by their rotation
 * and `transformation`. Every billboard mode is drawn as `fixed` (a still Render has no camera to
 * turn towards that would make sense across Views); `brightness` overrides the light.
 *
 *   pose = translate(pos) · rotationYXZ(−yaw, pitch, 0) · transformation
 *   block_display: the block model at the origin (0..1)
 *   item_display:  rotY(π), then the item in its `item_display` context
 *   text_display:  rotY(π) · scale(−0.025), lines of `line_width` pixels, background behind
 */

import { DEGREES, Pose } from '../builtin/boxes.ts';
import { flattenComponent, parseStoredComponent } from '../builtin/textComponent.ts';
import { parseItemStack, type ItemDisplayContext } from '../items/index.ts';
import { CUTOUT, TRANSLUCENT } from '../mesh/bake.ts';
import type { CellQuad } from '../mesh/sources.ts';
import type { RgbaImage } from '../atlas/png.ts';
import type { Entity, NbtCompound, NbtValue } from '../types.ts';
import type { EntityKit } from './kit.ts';
import { blockState, bool, compound, isCompound, num, numbers, rotation, str } from './nbt.ts';
import { addGlyphImages, lineQuads, rectQuad, splitLines } from './text.ts';
import type { EntityDrawing, EntityPiece, EntitySource } from './types.ts';

/** A 3×3 row-major linear map and a translation. */
export interface Affine {
  readonly linear: readonly number[];
  readonly translation: readonly [number, number, number];
}

const IDENTITY3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

function mul3(a: readonly number[], b: readonly number[]): number[] {
  const out = new Array<number>(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out[r * 3 + c] = a[r * 3]! * b[c]! + a[r * 3 + 1]! * b[3 + c]! + a[r * 3 + 2]! * b[6 + c]!;
  return out;
}

/** A unit quaternion (x, y, z, w) as a row-major rotation matrix (JOML's `Matrix3f.rotation(q)`). */
export function quaternionMatrix(x: number, y: number, z: number, w: number): number[] {
  const n = Math.hypot(x, y, z, w) || 1;
  x /= n;
  y /= n;
  z /= n;
  w /= n;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
}

/** A rotation as `Transformation`'s codec reads it: `[x, y, z, w]` or `{angle, axis}`. */
export function readRotation(value: NbtValue | undefined): number[] {
  const q = numbers(value, 4);
  if (q !== undefined) return quaternionMatrix(q[0]!, q[1]!, q[2]!, q[3]!);
  if (isCompound(value)) {
    const angle = num(value, 'angle') ?? 0;
    const axis = numbers(value['axis'], 3) ?? [0, 1, 0];
    const l = Math.hypot(axis[0]!, axis[1]!, axis[2]!) || 1;
    const s = Math.sin(angle / 2);
    return quaternionMatrix((axis[0]! / l) * s, (axis[1]! / l) * s, (axis[2]! / l) * s, Math.cos(angle / 2));
  }
  return IDENTITY3.slice();
}

/**
 * `transformation`: a row-major list of 16 numbers (a matrix), or `{translation, left_rotation,
 * scale, right_rotation}` composed as `T · L · S · R`. Identity when absent or unreadable.
 */
export function readTransformation(value: NbtValue | undefined): Affine {
  const m = numbers(value, 16);
  if (m !== undefined) return { linear: [m[0]!, m[1]!, m[2]!, m[4]!, m[5]!, m[6]!, m[8]!, m[9]!, m[10]!], translation: [m[3]!, m[7]!, m[11]!] };
  if (!isCompound(value)) return { linear: IDENTITY3, translation: [0, 0, 0] };
  const t = numbers(value['translation'], 3) ?? [0, 0, 0];
  const s = numbers(value['scale'], 3) ?? [1, 1, 1];
  const left = readRotation(value['left_rotation']);
  const right = readRotation(value['right_rotation']);
  const linear = mul3(mul3(left, [s[0]!, 0, 0, 0, s[1]!, 0, 0, 0, s[2]!]), right);
  return { linear, translation: [t[0]!, t[1]!, t[2]!] };
}

/** The display's pose: at its position, turned by its rotation (`fixed` billboard), then transformed. */
export function displayPose(entity: Entity): Pose {
  const [yaw, pitch] = rotation(entity.nbt);
  const t = readTransformation(entity.nbt['transformation']);
  return Pose.IDENTITY.translate(entity.pos[0], entity.pos[1], entity.pos[2])
    .rotateY(-yaw * DEGREES)
    .rotateX(pitch * DEGREES)
    .translate(t.translation[0], t.translation[1], t.translation[2])
    .linear(t.linear);
}

/** `brightness: {sky, block}`, when set. */
function brightness(nbt: NbtCompound): readonly [number, number] | undefined {
  const b = compound(nbt, 'brightness');
  if (b === undefined) return undefined;
  return [num(b, 'sky') ?? 0, num(b, 'block') ?? 0];
}

const ITEM_CONTEXTS: readonly ItemDisplayContext[] = [
  'none', 'thirdperson_lefthand', 'thirdperson_righthand', 'firstperson_lefthand', 'firstperson_righthand', 'head', 'gui', 'ground', 'fixed', 'on_shelf',
];

/** A 1×1 white pixel with the given alpha, for text backgrounds (tinted by the quad colour). */
function backgroundTexture(alpha: number): { id: string; image: () => RgbaImage } {
  return {
    id: `tuff-kit:entity/text-background/${alpha}`,
    image: () => ({ width: 1, height: 1, pixels: new Uint8Array([255, 255, 255, alpha]) }),
  };
}

/** The default text-display background (`default_background`): black at the game's default 25 % text background opacity. */
const DEFAULT_BACKGROUND = Math.trunc(0.25 * 255) << 24;

export function displaySource(kit: EntityKit): EntitySource {
  return {
    name: 'display',
    stacks(entity) {
      if (entity.id !== 'minecraft:item_display') return [];
      const stack = parseItemStack(entity.nbt['item']);
      return stack === undefined ? [] : [stack];
    },
    draw(entity, scene): EntityDrawing | undefined {
      const kind = entity.id;
      if (kind !== 'minecraft:block_display' && kind !== 'minecraft:item_display' && kind !== 'minecraft:text_display') return undefined;
      const pose = displayPose(entity);
      const light = brightness(entity.nbt);
      const piece = (quads: CellQuad[]): EntityPiece => ({ quads, lightAt: entity.pos, ...(light !== undefined && { light }) });

      if (kind === 'minecraft:block_display') {
        const state = blockState(entity.nbt['block_state']);
        if (state === undefined || state.name === 'minecraft:air') return { kind: 'invisible' };
        return { kind: 'drawn', pieces: [piece(kit.blocks.quads(state, pose, 'block'))] };
      }

      if (kind === 'minecraft:item_display') {
        const stack = parseItemStack(entity.nbt['item']);
        if (stack === undefined) return { kind: 'invisible' };
        const name = str(entity.nbt, 'item_display') ?? 'none';
        const context = (ITEM_CONTEXTS as readonly string[]).includes(name) ? (name as ItemDisplayContext) : 'none';
        return { kind: 'drawn', pieces: [piece(kit.items.bake(stack, context, pose.rotateY(Math.PI)))] };
      }

      // Text display.
      const font = kit.font;
      const runs = flattenComponent(parseStoredComponent(entity.nbt['text']), kit.translations);
      const lineWidth = num(entity.nbt, 'line_width') ?? 200;
      const lines = runs.length === 0 ? [] : splitLines(runs, font, lineWidth);
      let width = 0;
      for (const line of lines) width = Math.max(width, line.width);
      const height = lines.length * 10 - 1;
      const textPose = pose.rotateY(Math.PI).scale(-0.025, -0.025, -0.025).translate(1 - width / 2, -height, 0);
      const quads: CellQuad[] = [];
      const background = bool(entity.nbt, 'default_background') ? DEFAULT_BACKGROUND : (num(entity.nbt, 'background') ?? 0x40000000);
      const alpha = (background >>> 24) & 255;
      if (alpha !== 0) {
        const bg = backgroundTexture(alpha);
        scene.images.add(bg.id, bg.image);
        quads.push(rectQuad(-1, -1, width, height, -0.2, textPose, bg.id, alpha === 255 ? CUTOUT : TRANSLUCENT, background & 0xffffff, 0));
      }
      const opacity = (num(entity.nbt, 'text_opacity') ?? -1) & 255;
      // `Font` draws an alpha below 4 as opaque; the text shader discards alpha below 0.1.
      if (opacity < 4 || opacity >= 26) {
        addGlyphImages(lines, scene.images);
        const shadow = bool(entity.nbt, 'shadow');
        const align = str(entity.nbt, 'alignment') ?? 'center';
        lines.forEach((line, i) => {
          const x = align === 'left' ? 0 : align === 'right' ? width - line.width : width / 2 - line.width / 2;
          lineQuads(line, x, i * 10, textPose, { color: 0xffffff, shadow }, quads);
        });
      }
      if (quads.length === 0) return { kind: 'invisible' };
      const missing = opacity >= 26 && opacity < 255 ? ['text opacity (drawn opaque)'] : [];
      return { kind: 'drawn', pieces: [piece(quads)], ...(missing.length > 0 && { missing }) };
    },
  };
}
