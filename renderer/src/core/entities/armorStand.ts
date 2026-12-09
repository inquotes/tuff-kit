/**
 * Armour stands (`ArmorStandRenderer`, `ArmorStandModel`, `ArmorStandArmorModel`), still (no
 * wiggle), with:
 *
 * - `Pose` (head, body, arms, legs in degrees), `Small` (the baby transform), `ShowArms`,
 *   `NoBasePlate`, `Invisible` (the stand isn't drawn, what it wears and holds is), rotation;
 * - armour in the head, chest, legs and feet slots through the equipment layers
 *   (`equipment/<asset>.json`: `entity/equipment/humanoid[_leggings]/<texture>`, leather dyed);
 * - items in the hands through the item renderer (`thirdperson_*hand`);
 * - in the head slot, anything that isn't armour: mob skulls and heads on the skull model
 *   (player heads with the profile's fallback skin), any other item through the item renderer in
 *   the `head` context (`CustomHeadLayer`).
 *
 * Not drawn: elytra (`WingsLayer`), armour trims, enchantment glint, the name tag.
 */

import { readJson } from '../assets/index.ts';
import { DEGREES, Pose, type EntityBox, type EntityModel, type EntityPart } from '../builtin/boxes.ts';
import { DRAGON_HEAD_MODEL, humanoidHeadModel, MOB_HEAD_MODEL, PIGLIN_HEAD_MODEL, SKULL_TEXTURES, type SkullType } from '../builtin/head.ts';
import { readHeadProfile } from '../builtin/headProfile.ts';
import { fallbackSkinTexture } from '../builtin/headSkin.ts';
import { parseItemStack, type ItemStack } from '../items/index.ts';
import type { CellQuad } from '../mesh/sources.ts';
import type { Entity, NbtCompound, NbtValue, Vec3 } from '../types.ts';
import type { EntityKit } from './kit.ts';
import { bool, compound, isCompound, numbers, rotation, str } from './nbt.ts';
import type { EntityDrawing, EntitySource } from './types.ts';

export const ARMOR_STAND_TEXTURE = 'minecraft:entity/armorstand/armorstand';

export type Rotations = readonly [number, number, number];

/** `ArmorStand.ArmorStandPose`, degrees. */
export interface StandPose {
  readonly head: Rotations;
  readonly body: Rotations;
  readonly leftArm: Rotations;
  readonly rightArm: Rotations;
  readonly leftLeg: Rotations;
  readonly rightLeg: Rotations;
}

export const DEFAULT_POSE: StandPose = {
  head: [0, 0, 0],
  body: [0, 0, 0],
  leftArm: [-10, 0, -10],
  rightArm: [-15, 0, 10],
  leftLeg: [-1, 0, -1],
  rightLeg: [1, 0, 1],
};

/** `Pose` as saved (`Head`, `Body`, `LeftArm`, …: three floats each; missing ones take the defaults). */
export function readStandPose(value: NbtValue | undefined): StandPose {
  if (!isCompound(value)) return DEFAULT_POSE;
  const r = (key: string, fallback: Rotations): Rotations => {
    const n = numbers(value[key], 3);
    return n === undefined ? fallback : [n[0]!, n[1]!, n[2]!];
  };
  return {
    head: r('Head', DEFAULT_POSE.head),
    body: r('Body', DEFAULT_POSE.body),
    leftArm: r('LeftArm', DEFAULT_POSE.leftArm),
    rightArm: r('RightArm', DEFAULT_POSE.rightArm),
    leftLeg: r('LeftLeg', DEFAULT_POSE.leftLeg),
    rightLeg: r('RightLeg', DEFAULT_POSE.rightLeg),
  };
}

const rad = (r: Rotations): Vec3 => [r[0] * DEGREES, r[1] * DEGREES, r[2] * DEGREES];

/** A root part's pose: offset, rotation and scale, after `HumanoidModel.BABY_TRANSFORMER` when small. */
interface PartPose {
  readonly offset: Vec3;
  readonly rotation: Vec3;
  readonly scale: number;
}

/** `BabyModelTransform(scaleHead, 16, 0, 2, 2, 24, {head})`: the head moved 16 down and scaled 0.75, the rest moved 24 down and halved (offsets scale too). */
function partPose(name: string, offset: Vec3, rotation: Vec3, small: boolean): PartPose {
  if (!small) return { offset, rotation, scale: 1 };
  const head = name === 'head';
  const f = head ? 0.75 : 0.5;
  const dy = head ? 16 : 24;
  return { offset: [offset[0] * f, (offset[1] + dy) * f, offset[2] * f], rotation, scale: f };
}

function part(pose: PartPose, boxes: readonly EntityBox[], children?: readonly EntityPart[]): EntityPart {
  return {
    offset: pose.offset,
    rotation: pose.rotation,
    ...(pose.scale !== 1 && { scale: [pose.scale, pose.scale, pose.scale] as const }),
    boxes,
    ...(children !== undefined && { children }),
  };
}

export interface StandOptions {
  readonly pose: StandPose;
  readonly small: boolean;
  readonly showArms: boolean;
  readonly basePlate: boolean;
  /** Entity yaw, degrees: the base plate turns back by it so it stays square to the world. */
  readonly yaw: number;
}

/** Root-part poses of the stand (and of its armour, which copies them). */
export function standPartPoses(o: StandOptions): Record<'head' | 'body' | 'right_arm' | 'left_arm' | 'right_leg' | 'left_leg' | 'base_plate', PartPose> {
  return {
    head: partPose('head', [0, 1, 0], rad(o.pose.head), o.small),
    body: partPose('body', [0, 0, 0], rad(o.pose.body), o.small),
    right_arm: partPose('right_arm', [-5, 2, 0], rad(o.pose.rightArm), o.small),
    left_arm: partPose('left_arm', [5, 2, 0], rad(o.pose.leftArm), o.small),
    right_leg: partPose('right_leg', [-1.9, 12, 0], rad(o.pose.rightLeg), o.small),
    left_leg: partPose('left_leg', [1.9, 12, 0], rad(o.pose.leftLeg), o.small),
    base_plate: partPose('base_plate', [0, 12, 0], [0, -o.yaw * DEGREES, 0], o.small),
  };
}

/** `ArmorStandModel` posed. */
export function armorStandModel(o: StandOptions): EntityModel {
  const p = standPartPoses(o);
  const bodyStick = partPose('stick', [0, 0, 0], rad(o.pose.body), o.small);
  const parts: EntityPart[] = [
    part(p.head, [{ uv: [0, 0], from: [-1, -7, -1], size: [2, 7, 2] }]),
    part(p.body, [{ uv: [0, 26], from: [-6, 0, -1.5], size: [12, 3, 3] }]),
    part(p.right_leg, [{ uv: [8, 0], from: [-1, 0, -1], size: [2, 11, 2] }]),
    part(p.left_leg, [{ uv: [40, 16], from: [-1, 0, -1], size: [2, 11, 2], mirror: true }]),
    part(bodyStick, [{ uv: [16, 0], from: [-3, 3, -1], size: [2, 7, 2] }]),
    part(bodyStick, [{ uv: [48, 16], from: [1, 3, -1], size: [2, 7, 2] }]),
    part(bodyStick, [{ uv: [0, 48], from: [-4, 10, -1], size: [8, 2, 2] }]),
  ];
  if (o.showArms) {
    parts.push(part(p.right_arm, [{ uv: [24, 0], from: [-2, -2, -1], size: [2, 12, 2] }]));
    parts.push(part(p.left_arm, [{ uv: [32, 16], from: [0, -2, -1], size: [2, 12, 2], mirror: true }]));
  }
  if (o.basePlate) parts.push(part(p.base_plate, [{ uv: [0, 32], from: [-6, 11, -6], size: [12, 1, 12] }]));
  return { sheet: [64, 64], parts };
}

export type ArmorSlot = 'head' | 'chest' | 'legs' | 'feet';

/** `ArmorStandArmorModel` parts worn for one slot (`HumanoidModel.ADULT_ARMOR_PARTS_PER_SLOT`), posed like the stand. */
export function armorModel(o: StandOptions, slot: ArmorSlot): EntityModel {
  const p = standPartPoses(o);
  const deform = slot === 'legs' ? 0.5 : 1;
  const parts: EntityPart[] = [];
  if (slot === 'head') {
    parts.push(
      part(p.head, [{ uv: [0, 0], from: [-4, -8, -4], size: [8, 8, 8], inflate: deform }], [
        { boxes: [{ uv: [32, 0], from: [-4, -8, -4], size: [8, 8, 8], inflate: deform + 0.5 }] },
      ]),
    );
  }
  if (slot === 'chest' || slot === 'legs') parts.push(part(p.body, [{ uv: [16, 16], from: [-4, 0, -2], size: [8, 12, 4], inflate: deform }]));
  if (slot === 'chest') {
    parts.push(part(p.right_arm, [{ uv: [40, 16], from: [-3, -2, -2], size: [4, 12, 4], inflate: deform }]));
    parts.push(part(p.left_arm, [{ uv: [40, 16], from: [-1, -2, -2], size: [4, 12, 4], inflate: deform, mirror: true }]));
  }
  if (slot === 'legs' || slot === 'feet') {
    // The stand's armour legs sit at y 11 (not the humanoid 12) and are 0.1 thinner.
    const right = partPose('right_leg', [-1.9, 11, 0], rad(o.pose.rightLeg), o.small);
    const left = partPose('left_leg', [1.9, 11, 0], rad(o.pose.leftLeg), o.small);
    parts.push(part(right, [{ uv: [0, 16], from: [-2, 0, -2], size: [4, 12, 4], inflate: deform - 0.1 }]));
    parts.push(part(left, [{ uv: [0, 16], from: [-2, 0, -2], size: [4, 12, 4], inflate: deform - 0.1, mirror: true }]));
  }
  return { sheet: [64, 32], parts };
}

/** `ModelPart.translateAndRotate`. */
export function partTransform(pose: Pose, p: PartPose): Pose {
  let out = pose.translate(p.offset[0] / 16, p.offset[1] / 16, p.offset[2] / 16).rotateZ(p.rotation[2]).rotateY(p.rotation[1]).rotateX(p.rotation[0]);
  if (p.scale !== 1) out = out.scale(p.scale, p.scale, p.scale);
  return out;
}

// ---------------------------------------------------------------------------
// Equipment
// ---------------------------------------------------------------------------

export interface Equipment {
  readonly head?: ItemStack | undefined;
  readonly chest?: ItemStack | undefined;
  readonly legs?: ItemStack | undefined;
  readonly feet?: ItemStack | undefined;
  readonly mainhand?: ItemStack | undefined;
  readonly offhand?: ItemStack | undefined;
}

/** 26.3's `equipment: {head, chest, legs, feet, mainhand, offhand}`, or the old `ArmorItems` (feet first) and `HandItems`. */
export function readEquipment(nbt: NbtCompound): Equipment {
  const eq = compound(nbt, 'equipment');
  if (eq !== undefined) {
    return {
      head: parseItemStack(eq['head']),
      chest: parseItemStack(eq['chest']),
      legs: parseItemStack(eq['legs']),
      feet: parseItemStack(eq['feet']),
      mainhand: parseItemStack(eq['mainhand']),
      offhand: parseItemStack(eq['offhand']),
    };
  }
  const armor = Array.isArray(nbt['ArmorItems']) ? (nbt['ArmorItems'] as NbtValue[]) : [];
  const hands = Array.isArray(nbt['HandItems']) ? (nbt['HandItems'] as NbtValue[]) : [];
  return {
    feet: parseItemStack(armor[0]),
    legs: parseItemStack(armor[1]),
    chest: parseItemStack(armor[2]),
    head: parseItemStack(armor[3]),
    mainhand: parseItemStack(hands[0]),
    offhand: parseItemStack(hands[1]),
  };
}

const ARMOR_MATERIALS: Readonly<Record<string, string>> = {
  leather: 'leather',
  chainmail: 'chainmail',
  iron: 'iron',
  golden: 'gold',
  diamond: 'diamond',
  netherite: 'netherite',
  copper: 'copper',
};
const ARMOR_PIECES: Readonly<Record<string, ArmorSlot>> = { helmet: 'head', chestplate: 'chest', leggings: 'legs', boots: 'feet' };

/**
 * The equipment asset and slot an item is worn with (the item's `equippable` component; the
 * vanilla armour items' defaults, which aren't saved with the stack, from their IDs).
 */
export function equippable(stack: ItemStack): { asset: string; slot: string } | undefined {
  const component = stack.components['minecraft:equippable'];
  if (isCompound(component)) {
    const slot = str(component, 'slot');
    const asset = str(component, 'asset_id');
    if (slot !== undefined && asset !== undefined) return { asset: asset.includes(':') ? asset : `minecraft:${asset}`, slot };
    return undefined;
  }
  if (stack.id === 'minecraft:turtle_helmet') return { asset: 'minecraft:turtle_scute', slot: 'head' };
  if (stack.id === 'minecraft:elytra') return { asset: 'minecraft:elytra', slot: 'chest' };
  const m = /^minecraft:([a-z]+)_(helmet|chestplate|leggings|boots)$/.exec(stack.id);
  if (m === null) return undefined;
  const material = ARMOR_MATERIALS[m[1]!];
  return material === undefined ? undefined : { asset: `minecraft:${material}`, slot: ARMOR_PIECES[m[2]!]! };
}

/** `dyed_color` (an int, or `{rgb}`), as 0xRRGGBB. */
function dyedColor(stack: ItemStack): number | undefined {
  const value = stack.components['minecraft:dyed_color'];
  if (typeof value === 'number') return value & 0xffffff;
  if (isCompound(value) && typeof value['rgb'] === 'number') return value['rgb'] & 0xffffff;
  return undefined;
}

interface EquipmentLayer {
  readonly texture: string;
  readonly color: number;
}

const SKULLS: Readonly<Record<string, SkullType>> = {
  'minecraft:skeleton_skull': 'skeleton',
  'minecraft:wither_skeleton_skull': 'wither_skeleton',
  'minecraft:zombie_head': 'zombie',
  'minecraft:creeper_head': 'creeper',
  'minecraft:dragon_head': 'dragon',
  'minecraft:piglin_head': 'piglin',
  'minecraft:player_head': 'player',
};

/** The stack's `profile` component, as a head block entity holds it. */
function profileOf(stack: ItemStack): NbtCompound {
  const profile = stack.components['minecraft:profile'];
  return profile === undefined ? {} : { profile };
}

function skullModel(type: SkullType): EntityModel {
  switch (type) {
    case 'zombie':
      return humanoidHeadModel([64, 64]);
    case 'player':
      return humanoidHeadModel([64, 64]);
    case 'piglin':
      return PIGLIN_HEAD_MODEL;
    case 'dragon':
      return DRAGON_HEAD_MODEL;
    default:
      return MOB_HEAD_MODEL;
  }
}

export function armorStandSource(kit: EntityKit): EntitySource {
  const layers = new Map<string, readonly (EquipmentLayer & { dyeable: boolean })[] | undefined>();
  const equipmentLayers = (asset: string, type: string) => {
    const key = `${asset}|${type}`;
    if (!layers.has(key)) {
      const c = asset.indexOf(':');
      const json = readJson(kit.assets, `assets/${asset.slice(0, c)}/equipment/${asset.slice(c + 1)}.json`) as
        | { layers?: Record<string, { texture?: string; dyeable?: { color_when_undyed?: number } }[]> }
        | undefined;
      const list = json?.layers?.[type];
      layers.set(
        key,
        list?.flatMap((l) => {
          if (typeof l.texture !== 'string') return [];
          const t = l.texture.includes(':') ? l.texture : `minecraft:${l.texture}`;
          const tc = t.indexOf(':');
          const undyed = l.dyeable?.color_when_undyed;
          return [{ texture: `${t.slice(0, tc)}:entity/equipment/${type}/${t.slice(tc + 1)}`, color: undyed === undefined ? -1 : undyed & 0xffffff, dyeable: l.dyeable !== undefined }];
        }),
      );
    }
    return layers.get(key);
  };

  return {
    name: 'armor-stand',
    stacks(entity) {
      if (entity.id !== 'minecraft:armor_stand') return [];
      const eq = readEquipment(entity.nbt);
      return [eq.head, eq.chest, eq.legs, eq.feet, eq.mainhand, eq.offhand].filter((s): s is ItemStack => s !== undefined);
    },
    draw(entity: Entity): EntityDrawing | undefined {
      if (entity.id !== 'minecraft:armor_stand') return undefined;
      const [yaw] = rotation(entity.nbt);
      const o: StandOptions = {
        pose: readStandPose(entity.nbt['Pose']),
        small: bool(entity.nbt, 'Small'),
        showArms: bool(entity.nbt, 'ShowArms'),
        basePlate: !bool(entity.nbt, 'NoBasePlate'),
        yaw,
      };
      const invisible = bool(entity.nbt, 'Invisible');
      const [x, y, z] = entity.pos;
      const root = Pose.IDENTITY.translate(x, y, z)
        .rotateY((180 - yaw) * DEGREES)
        .scale(-1, -1, 1)
        .translate(0, -1.501, 0);
      const quads: CellQuad[] = [];
      const missing = new Set<string>();
      if (!invisible) quads.push(...kit.model(armorStandModel(o), root, ARMOR_STAND_TEXTURE, 'cutout'));

      // Armour (`HumanoidArmorLayer`): chest, legs, feet, head.
      const eq = readEquipment(entity.nbt);
      let headDrawnAsArmor = false;
      for (const slot of ['chest', 'legs', 'feet', 'head'] as const) {
        const stack = eq[slot];
        if (stack === undefined) continue;
        const e = equippable(stack);
        if (e === undefined || e.slot !== slot) continue;
        if (stack.components['minecraft:trim'] !== undefined) missing.add('armour trims');
        if (e.asset === 'minecraft:elytra') {
          missing.add('elytra');
          continue;
        }
        const list = equipmentLayers(e.asset, slot === 'legs' ? 'humanoid_leggings' : 'humanoid');
        if (list === undefined || list.length === 0) continue;
        if (slot === 'head') headDrawnAsArmor = true;
        const model = armorModel(o, slot);
        for (const layer of list) {
          const color = layer.dyeable ? (dyedColor(stack) ?? layer.color) : -1;
          quads.push(...kit.model(model, root, layer.texture, 'cutout', color));
        }
      }

      const p = standPartPoses(o);
      // Hand items (`ItemInHandLayer`): the arm's transform, then into the hand.
      for (const side of ['right', 'left'] as const) {
        const stack = side === 'right' ? eq.mainhand : eq.offhand;
        if (stack === undefined) continue;
        const hand = partTransform(root, side === 'right' ? p.right_arm : p.left_arm)
          .rotateX(-90 * DEGREES)
          .rotateY(180 * DEGREES)
          .translate((side === 'left' ? -1 : 1) / 16, 0.125, -0.625);
        quads.push(...kit.items.bake(stack, side === 'right' ? 'thirdperson_righthand' : 'thirdperson_lefthand', hand));
      }

      // The head slot when it isn't armour (`CustomHeadLayer`).
      if (eq.head !== undefined && !headDrawnAsArmor && equippable(eq.head)?.slot !== 'head') {
        const head = partTransform(root, p.head);
        const skull = SKULLS[eq.head.id];
        if (skull !== undefined) {
          const texture = skull === 'player' ? fallbackSkinTexture(readHeadProfile(profileOf(eq.head))) : SKULL_TEXTURES[skull];
          if (skull === 'player') missing.add('player-head skins (drawn with the default skin)');
          quads.push(...kit.model(skullModel(skull), head.scale(1.1875, 1.1875, 1.1875), texture, 'cutout'));
        } else {
          const pose = head.translate(0, -0.25, 0).rotateY(180 * DEGREES).scale(0.625, -0.625, -0.625);
          quads.push(...kit.items.bake(eq.head, 'head', pose));
        }
      }
      if (quads.length === 0) return { kind: 'invisible' };
      const eye = o.small ? 0.9875 : 1.7775;
      return { kind: 'drawn', pieces: [{ quads, lightAt: [x, y + eye, z] }], ...(missing.size > 0 && { missing: [...missing] }) };
    },
  };
}
