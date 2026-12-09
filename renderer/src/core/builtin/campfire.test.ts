import { describe, expect, it } from 'vitest';
import type { BlockState } from '../types.ts';
import type { Pose } from './boxes.ts';
import { campfireItems, campfireSlotDirection, campfireSlotPose, isCampfire } from './campfire.ts';

const r = (v: number) => Math.round(v * 1e4) / 1e4 + 0;
const at = (pose: Pose, x: number, y: number, z: number) => {
  const m = pose.m;
  return [m[0]! * x + m[1]! * y + m[2]! * z + m[3]!, m[4]! * x + m[5]! * y + m[6]! * z + m[7]!, m[8]! * x + m[9]! * y + m[10]! * z + m[11]!].map(r);
};
const state = (name: string, properties: Record<string, string> = {}): BlockState => ({ name: `minecraft:${name}`, properties });

describe('campfires', () => {
  it('recognises both campfires', () => {
    expect(isCampfire(state('campfire'))).toBe(true);
    expect(isCampfire(state('soul_campfire'))).toBe(true);
    expect(isCampfire(state('fire'))).toBe(false);
  });

  it('turns slot i towards (i + facing) in 2D order south, west, north, east', () => {
    expect([0, 1, 2, 3].map((i) => campfireSlotDirection('south', i))).toEqual(['south', 'west', 'north', 'east']);
    expect([0, 1, 2, 3].map((i) => campfireSlotDirection('north', i))).toEqual(['north', 'east', 'south', 'west']);
    expect([0, 1, 2, 3].map((i) => campfireSlotDirection('east', i))).toEqual(['east', 'south', 'west', 'north']);
  });

  it('lays each item flat, 3/8 size, in its own corner just above the logs', () => {
    const corners = new Set<string>();
    for (let i = 0; i < 4; i++) {
      const pose = campfireSlotPose('north', i);
      const origin = at(pose, 0, 0, 0);
      expect(origin[1]).toBe(0.4492);
      expect([Math.abs(origin[0]! - 0.5), Math.abs(origin[2]! - 0.5)]).toEqual([0.3125, 0.3125]);
      corners.add(`${origin[0]},${origin[2]}`);
      // Flat: the item's z axis (its thickness) points straight up or down, its x/y axes are level.
      const up = at(pose, 0, 0, 1).map((v, k) => r(v - origin[k]!));
      expect([up[0], Math.abs(up[1]!), up[2]]).toEqual([0, 0.375, 0]);
      expect(r(at(pose, 1, 0, 0)[1]! - origin[1]!)).toBe(0);
      expect(r(at(pose, 0, 1, 0)[1]! - origin[1]!)).toBe(0);
    }
    expect(corners.size).toBe(4);
    // A slot's pose depends only on the direction it faces.
    expect(campfireSlotPose('north', 0).m).toEqual(campfireSlotPose('south', 2).m);
  });

  it('places the stacks it holds, by slot, in the fixed context', () => {
    const placed = campfireItems(state('campfire', { facing: 'west' }), {
      Items: [{ Slot: 1, id: 'minecraft:beef', count: 1 }, { Slot: 3, id: 'minecraft:cod', count: 1 }],
    });
    expect(placed.map((p) => [p.stack.id, p.display])).toEqual([['minecraft:beef', 'fixed'], ['minecraft:cod', 'fixed']]);
    expect(placed[0]!.pose.m).toEqual(campfireSlotPose('west', 1).m);
    expect(placed[1]!.pose.m).toEqual(campfireSlotPose('west', 3).m);
  });
});
