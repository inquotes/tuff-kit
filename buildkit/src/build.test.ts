import { describe, expect, it } from 'vitest';
import { parseLitematic } from '../../renderer/src/core/schematic/index.ts';
import { writeLitematic } from '../../renderer/src/core/schematic/index.ts';
import type { Build } from './build.ts';
import type { Mix, Pos } from './materials.ts';
import { BuildError } from './blocks.ts';
import { finished, testBuild } from './testing.ts';

/** A small cottage made with every piece. */
function cottage(b: Build): Build {
  const stone = b.mix({ cobblestone: 3, mossy_cobblestone: 1 }, { seed: 4 });
  b.fill([0, 0, 0], [6, 0, 8], stone);
  b.hollowBox([0, 1, 0], [6, 4, 8], b.gradient(['white_concrete', 'cobblestone', 'calcite'], { from: 1, to: 4 }), { top: false, bottom: false });
  b.frame([0, 1, 0], [6, 4, 8], 'spruce', { postEvery: 3, beamsAt: [4] });
  b.floor([1, 0, 1], [5, 0, 7], 'spruce_planks');
  b.door([3, 1, 8], 'spruce', { outside: 'south' });
  b.window([0, 2, 2], [0, 3, 3], 'glass_pane');
  b.gableRoof([0, 4, 0], [6, 4, 8], 'spruce', { ridge: 'x' });
  return b;
}

describe('placing blocks', () => {
  it('sets, reads back, overwrites and clears with air', () => {
    const b = testBuild();
    b.setBlock([1, 2, 3], 'spruce_stairs[facing=east]');
    expect(b.getBlock([1, 2, 3])).toBe('spruce_stairs[facing=east]');
    b.fill([0, 0, 0], [2, 2, 2], 'cobblestone');
    expect(b.getBlock([1, 1, 1])).toBe('cobblestone');
    b.fill([1, 1, 1], [1, 1, 1], 'air');
    expect(b.getBlock([1, 1, 1])).toBeUndefined();
    expect(b.blocks()).toHaveLength(27); // 26 left of the cube, and the stairs
  });

  it('rejects positions that are not whole numbers and runaway fills', () => {
    const b = testBuild();
    expect(() => b.setBlock([0, 1.5, 0], 'stone')).toThrow(/\[x, y, z\] in whole numbers/);
    expect(() => b.fill([0, 0, 0], [999, 999, 999], 'cobblestone')).toThrow(BuildError);
    expect(() => b.setBlock([0, 0, 0], 'spruce_stair')).toThrow(/Did you mean spruce_stairs/);
  });

  it('makes a hollow box with its inside cleared, open at the top or bottom when asked', () => {
    const b = testBuild();
    b.fill([1, 1, 1], [3, 3, 3], 'spruce_planks');
    b.hollowBox([0, 0, 0], [4, 4, 4], 'cobblestone');
    expect(b.getBlock([2, 2, 2])).toBeUndefined();
    expect(b.getBlock([2, 4, 2])).toBe('cobblestone');
    expect(b.getBlock([2, 0, 2])).toBe('cobblestone');
    const open = testBuild();
    open.hollowBox([0, 0, 0], [4, 4, 4], 'cobblestone', { top: false });
    expect(open.getBlock([2, 4, 2])).toBeUndefined();
    expect(open.getBlock([0, 4, 2])).toBe('cobblestone');
  });

  it('turns logs to run along posts and beams, with posts every few blocks', () => {
    const b = testBuild();
    b.frame([0, 0, 0], [6, 3, 4], 'spruce', { postEvery: 3 });
    expect(b.getBlock([0, 2, 0])).toBe('spruce_log[axis=y]');
    expect(b.getBlock([3, 2, 0])).toBe('spruce_log[axis=y]');
    expect(b.getBlock([2, 2, 0])).toBeUndefined();
    expect(b.getBlock([1, 3, 0])).toBe('spruce_log[axis=x]');
    expect(b.getBlock([0, 0, 2])).toBe('spruce_log[axis=z]');
    expect(b.getBlock([2, 2, 2])).toBeUndefined();
    const planks = testBuild();
    planks.frame([0, 0, 0], [2, 2, 2], 'spruce_planks', { beams: 'stripped_spruce_log' });
    expect(planks.getBlock([0, 1, 0])).toBe('spruce_planks');
    expect(planks.getBlock([1, 2, 0])).toBe('stripped_spruce_log[axis=x]');
  });

  it('puts posts at chosen places per wall, or at a spacing per axis, always with corner posts', () => {
    const b = testBuild();
    b.frame([0, 0, 0], [6, 3, 4], 'spruce', { postEvery: 3, postsAt: { south: [2, 4] } });
    const post = (x: number, z: number): boolean => b.getBlock([x, 2, z]) === 'spruce_log[axis=y]';
    // South (z = 4): corners and the chosen 2 and 4, not the spacing's 3.
    expect([0, 1, 2, 3, 4, 5, 6].filter((x) => post(x, 4))).toEqual([0, 2, 4, 6]);
    // North keeps the spacing.
    expect([0, 1, 2, 3, 4, 5, 6].filter((x) => post(x, 0))).toEqual([0, 3, 6]);
    expect([0, 1, 2, 3, 4].filter((z) => post(0, z))).toEqual([0, 3, 4]);

    const axes = testBuild();
    axes.frame([0, 0, 0], [6, 3, 4], 'spruce', { postEvery: { x: 2 } });
    const axisPost = (x: number, z: number): boolean => axes.getBlock([x, 2, z]) === 'spruce_log[axis=y]';
    expect([0, 1, 2, 3, 4, 5, 6].filter((x) => axisPost(x, 0))).toEqual([0, 2, 4, 6]);
    expect([0, 1, 2, 3, 4].filter((z) => axisPost(6, z))).toEqual([0, 4]);

    expect(() => testBuild().frame([0, 0, 0], [6, 3, 4], 'spruce', { postsAt: { south: [7] } })).toThrow(/not on the south wall \(x 0\.\.6\)/);
    expect(() => testBuild().frame([0, 0, 0], [6, 3, 4], 'spruce', { postEvery: { z: 1.5 } })).toThrow(/postEvery\.z must be a whole number/);
  });

  it('sets a window back into the wall with a reveal, so its panes join flat', () => {
    const b = testBuild();
    b.hollowBox([0, 0, 0], [6, 4, 6], 'calcite', { top: false });
    b.window([2, 2, 6], [3, 3, 6], 'glass_pane', { outside: 'south', setBack: 1 });
    expect(b.isEmpty([2, 2, 6])).toBe(true);
    expect(b.getBlock([3, 3, 5])).toBe('glass_pane');
    // The reveal: beside, above and below the pane, one block in.
    for (const p of [[1, 2, 5], [4, 3, 5], [2, 1, 5], [3, 4, 5]] as Pos[]) expect(b.getBlock(p)).toBe('calcite');
    expect(b.isEmpty([1, 1, 5])).toBe(true);
    const pane = finished(b, [2, 2, 5]);
    expect([pane['east'], pane['west'], pane['north'], pane['south']]).toEqual(['true', 'true', 'false', 'false']);

    const logs = testBuild();
    logs.fill([0, 0, 0], [0, 3, 4], 'cobblestone');
    logs.window([0, 1, 2], [0, 2, 2], 'glass_pane', { outside: 'west', setBack: 1, reveal: 'spruce_planks' });
    expect(logs.getBlock([1, 1, 1])).toBe('spruce_planks');
    expect(logs.getBlock([1, 1, 2])).toBe('glass_pane');

    expect(() => b.window([2, 2, 6], [3, 3, 6], 'glass_pane', { setBack: 1 })).toThrow(/say which side is outside/);
    expect(() => b.window([2, 2, 6], [3, 3, 6], 'glass_pane', { outside: 'east', setBack: 1 })).toThrow(/same x/);
  });

  it('rings a box with a ledge of stairs stepping down away from it, with outer corners', () => {
    const b = testBuild();
    b.fill([0, 0, 0], [4, 1, 3], 'cobblestone');
    b.ledge([0, 0, 0], [4, 0, 3], b.mix({ cobblestone: 3, mossy_cobblestone: 1 }, { seed: 1 }));
    expect(b.getBlock([2, 0, 4])).toMatch(/^(mossy_)?cobblestone_stairs\[facing=north,half=bottom\]$/);
    expect(b.getBlock([-1, 0, 2])).toMatch(/stairs\[facing=east,half=bottom\]$/);
    expect(b.blocks().filter(([p]) => p[1] === 0 && (p[0] < 0 || p[0] > 4 || p[2] < 0 || p[2] > 3))).toHaveLength(22);
    for (const corner of [[-1, 0, -1], [5, 0, -1], [-1, 0, 4], [5, 0, 4]] as Pos[]) expect(finished(b, corner)['shape']).toMatch(/^outer_/);
    expect(finished(b, [2, 0, -1])['shape']).toBe('straight');
    const slabs = testBuild();
    slabs.ledge([0, 0, 0], [1, 0, 1], 'spruce', { shape: 'slab' });
    expect(slabs.getBlock([-1, 0, -1])).toBe('spruce_slab[type=bottom]');
    expect(() => slabs.ledge([0, 0, 0], [1, 1, 1], 'spruce')).toThrow(/same y/);
  });

  it('checks openings are flat and doors say which side is outside', () => {
    const b = testBuild();
    expect(() => b.window([0, 0, 0], [1, 1, 1], 'glass_pane')).toThrow(/one wall/);
    expect(() => b.floor([0, 0, 0], [1, 1, 1], 'spruce_planks')).toThrow(/same y/);
    // @ts-expect-error: outside is required
    expect(() => b.door([0, 0, 0], 'spruce', {})).toThrow(/which side is outside/);
  });
});

describe('gableRoof', () => {
  it('on an odd span: stairs rising one per block, a slab ridge, gables filled, closed on the walls', () => {
    const b = testBuild();
    b.hollowBox([0, 0, 0], [4, 3, 6], 'cobblestone', { top: false });
    const { eaveY, ridgeY } = b.gableRoof([0, 3, 0], [4, 3, 6], 'spruce', { ridge: 'z' });
    // Span across x: 5 + 2 overhang = 7, so 3 rows each side and a ridge.
    expect(eaveY).toBe(3);
    expect(ridgeY).toBe(6);
    expect(b.getBlock([-1, 3, 3])).toBe('spruce_stairs[facing=east,half=bottom]');
    expect(b.getBlock([0, 4, 3])).toBe('spruce_stairs[facing=east,half=bottom]');
    expect(b.getBlock([1, 5, 3])).toBe('spruce_stairs[facing=east,half=bottom]');
    expect(b.getBlock([5, 3, 3])).toBe('spruce_stairs[facing=west,half=bottom]');
    expect(b.getBlock([2, 6, 3])).toBe('spruce_slab[type=bottom]');
    // The ridge runs the whole length, overhang included.
    expect(b.getBlock([2, 6, -1])).toBe('spruce_slab[type=bottom]');
    expect(b.getBlock([2, 6, 7])).toBe('spruce_slab[type=bottom]');
    // Gable ends: planks under the slopes at z = 0 and z = 6, never past the walls.
    for (const z of [0, 6]) {
      expect(b.getBlock([1, 4, z])).toBe('spruce_planks');
      expect(b.getBlock([3, 4, z])).toBe('spruce_planks');
      expect(b.getBlock([2, 5, z])).toBe('spruce_planks');
    }
    expect(b.getBlock([2, 5, 3])).toBeUndefined();
    expect(b.schematic().report.warnings).toEqual([]);
    expect(b.schematic().report.checks.every((c) => c.ok)).toBe(true);
    // Every stair in the roof is straight: no stray corners.
    expect(finished(b, [1, 5, 3]).shape).toBe('straight');
  });

  it('on an even span: back-to-back stairs at the top and no cap; ridge along the longer side by default', () => {
    const b = testBuild();
    b.hollowBox([0, 0, 0], [5, 3, 2], 'cobblestone', { top: false });
    const { ridgeY } = b.gableRoof([0, 3, 0], [5, 3, 2], 'cobblestone_stairs', { overhang: 0 });
    // Ridge along x (6 long); span across z is 3 with no overhang: odd, so one row each side and a cap.
    expect(b.getBlock([2, 4, 0])).toBe('cobblestone_stairs[facing=south,half=bottom]');
    expect(b.getBlock([2, 4, 2])).toBe('cobblestone_stairs[facing=north,half=bottom]');
    expect(b.getBlock([2, 5, 1])).toBe('cobblestone_slab[type=bottom]');
    expect(ridgeY).toBe(5);

    const even = testBuild();
    even.hollowBox([0, 0, 0], [3, 3, 5], 'cobblestone', { top: false });
    const roof = even.gableRoof([0, 3, 0], [3, 3, 5], 'spruce', { ridge: 'z', overhang: 1 });
    // Span 4 + 2 = 6: three rows each side; the top two meet back to back.
    expect(roof.ridgeY).toBe(5);
    expect(even.getBlock([1, 5, 2])).toBe('spruce_stairs[facing=east,half=bottom]');
    expect(even.getBlock([2, 5, 2])).toBe('spruce_stairs[facing=west,half=bottom]');
    expect(even.getBlock([1, 6, 2])).toBeUndefined();
    expect(even.getBlock([1, 4, 0])).toBe('spruce_planks');
    expect(even.schematic().report.checks.every((c) => c.ok)).toBe(true);
  });

  it('warns when the walls stop short of the roof', () => {
    const b = testBuild();
    b.hollowBox([0, 0, 0], [4, 2, 4], 'cobblestone', { top: false });
    b.gableRoof([0, 3, 0], [4, 3, 4], 'spruce');
    expect(b.schematic().report.warnings.join('\n')).toMatch(/gableRoof: 6 place\(s\) under the roof's edge are empty.*reach y=3/);
  });

  it('takes stairs, slabs and gables from a Mix, one per position', () => {
    const b = testBuild();
    b.hollowBox([0, 0, 0], [4, 3, 4], 'cobblestone', { top: false });
    b.gableRoof([0, 3, 0], [4, 3, 4], b.mix(['cobblestone', 'mossy_cobblestone'], { seed: 2 }));
    const used = new Set(b.blocks().map(([, s]) => s.replace(/\[.*/, '')));
    expect(used).toContain('cobblestone_stairs');
    expect(used).toContain('mossy_cobblestone_stairs');
  });
});

describe('mix and gradient', () => {
  it('picks by seed and position only, so placing order never matters', () => {
    const a = testBuild();
    const m = a.mix({ cobblestone: 1, mossy_cobblestone: 1 }, { seed: 9 });
    const picks = Array.from({ length: 50 }, (_, i) => m.at([i, 0, 0]));
    expect(new Set(picks).size).toBe(2);
    expect(Array.from({ length: 50 }, (_, i) => m.at([i, 0, 0]))).toEqual(picks);
    const other = a.mix({ cobblestone: 1, mossy_cobblestone: 1 }, { seed: 10 });
    expect(Array.from({ length: 50 }, (_, i) => other.at([i, 0, 0]))).not.toEqual(picks);
    expect(() => a.mix(['cobble'])).toThrow(/Unknown block/);
    expect(() => a.mix({ cobblestone: 0 })).toThrow(/positive number/);
  });

  it('roughly follows its weights', () => {
    const m = testBuild().mix({ cobblestone: 3, mossy_cobblestone: 1 }, { seed: 1 });
    let mossy = 0;
    for (let x = 0; x < 60; x++) for (let z = 0; z < 60; z++) for (const y of [0, 10, 20]) if (m.at([x, y, z]) === 'mossy_cobblestone') mossy++;
    expect(mossy / 10800).toBeGreaterThan(0.2);
    expect(mossy / 10800).toBeLessThan(0.3);
  });

  /** Positions on a plane whose block differs from all four neighbours in the plane: single dots (of `only`, if given). */
  function dots(m: Mix, plane: (u: number, v: number) => Pos, n = 40, only?: string): number {
    let count = 0;
    for (let u = 1; u < n - 1; u++) {
      for (let v = 1; v < n - 1; v++) {
        const here = m.at(plane(u, v));
        if (only !== undefined && here !== only) continue;
        const around = [plane(u - 1, v), plane(u + 1, v), plane(u, v - 1), plane(u, v + 1)].map((p) => m.at(p));
        if (around.every((b) => b !== here)) count++;
      }
    }
    return count;
  }

  it('puts the lesser blocks in clumps, never single dots, on any wall or floor', () => {
    const m = testBuild().mix({ cobblestone: 3, mossy_cobblestone: 1 }, { seed: 4 });
    expect(m.description).toMatch(/in clumps/);
    for (const plane of [(u: number, v: number): Pos => [u, v, 7], (u: number, v: number): Pos => [7, v, u], (u: number, v: number): Pos => [u, 7, v]]) {
      expect(dots(m, plane, 40, 'mossy_cobblestone')).toBe(0);
      // A base block walled in by clumps is filled in, bar the rare one (about 1 in 7000).
      expect(dots(m, plane)).toBeLessThan(3);
    }
    const scatter = testBuild().mix({ cobblestone: 3, mossy_cobblestone: 1 }, { seed: 4, clumps: false });
    expect(dots(scatter, (u, v) => [u, v, 7])).toBeGreaterThan(100);
  });

  it('makes larger patches when the weights are closer, like 50/30/20', () => {
    const m = testBuild().mix({ cobblestone: 5, mossy_cobblestone: 3, deepslate: 2 }, { seed: 2 });
    const count = new Map<string, number>();
    for (let x = 0; x < 60; x++) for (let y = 0; y < 60; y++) count.set(m.at([x, y, 0]), (count.get(m.at([x, y, 0])) ?? 0) + 1);
    expect((count.get('cobblestone') ?? 0) / 3600).toBeGreaterThan(0.4);
    expect((count.get('mossy_cobblestone') ?? 0) / 3600).toBeGreaterThan(0.2);
    expect((count.get('deepslate') ?? 0) / 3600).toBeGreaterThan(0.12);
    expect(dots(m, (u, v) => [u, v, 0])).toBeLessThan(8);
  });

  it('waves the band edges of a gradient instead of drawing straight lines or dots', () => {
    const g = testBuild().gradient(['deepslate', 'cobblestone', 'calcite'], { from: 0, to: 12, seed: 5 });
    const rowsCrossed = new Set<number>();
    for (let y = 0; y <= 12; y++) {
      const row = new Set(Array.from({ length: 40 }, (_, x) => g.at([x, y, 0])));
      if (row.size > 1) rowsCrossed.add(y);
    }
    expect(rowsCrossed.size).toBeGreaterThan(1);
    expect(dots(g, (u, v) => [u, v, 0], 13)).toBe(0);
  });

  it('sorts a gradient by value, darkest at from, whatever order the blocks are given in', () => {
    const g = testBuild().gradient(['calcite', 'deepslate', 'cobblestone'], { axis: 'y', from: 0, to: 8, noise: 0 });
    expect(g.at([0, 0, 0])).toBe('deepslate');
    expect(g.at([0, 4, 0])).toBe('cobblestone');
    expect(g.at([0, 8, 0])).toBe('calcite');
    expect(g.at([0, -5, 0])).toBe('deepslate');
    const down = testBuild().gradient(['calcite', 'deepslate'], { axis: 'x', from: 10, to: 0, noise: 0 });
    expect(down.at([10, 0, 0])).toBe('deepslate');
    expect(down.at([0, 0, 0])).toBe('calcite');
  });

  it('gives the stairs of a block, a Family or a Mix', () => {
    const b = testBuild();
    expect(b.shaped('spruce', 'stairs', { facing: 'north' })).toBe('spruce_stairs[facing=north]');
    expect(b.shaped('cobblestone_wall', 'slab')).toBe('cobblestone_slab');
    const stairs = b.shaped(b.mix(['cobblestone', 'mossy_cobblestone']), 'stairs', { half: 'top' });
    expect(typeof stairs === 'string' ? stairs : stairs.at([0, 0, 0])).toMatch(/cobblestone_stairs\[half=top\]$/);
    expect(() => b.shaped('spruce', 'stairs', { facing: 'up' })).toThrow(/facing must be one of/);
  });
});

describe('the Schematic', () => {
  it('reads back through the renderer, moved so its corner is at 0,0,0, with every state complete', () => {
    const b = cottage(testBuild({ brief: { name: 'tiny-hut' } }));
    const { input, report } = b.schematic();
    const read = parseLitematic(writeLitematic(input));
    expect(read.name).toBe('Tiny Hut (scratch)');
    expect(read.dataVersion).toBe(5023);
    expect(read.regions).toHaveLength(1);
    const region = read.regions[0]!;
    expect(region.name).toBe('tiny-hut');
    expect(region.size).toEqual([9, 10, 11]);
    expect(report.min).toEqual([-1, 0, -1]);
    const at = (x: number, y: number, z: number) => region.states[region.cells[x + 1 + (z + 1) * 9 + y * 9 * 11]!]!;
    expect(at(3, 1, 8)).toEqual({ name: 'minecraft:spruce_door', properties: { facing: 'north', half: 'lower', hinge: 'left', open: 'false' } });
    expect(at(3, 2, 8)).toEqual({ name: 'minecraft:spruce_door', properties: { facing: 'north', half: 'upper', hinge: 'left', open: 'false' } });
    expect(at(0, 2, 2)).toEqual({ name: 'minecraft:glass_pane', properties: { east: 'false', north: 'true', south: 'true', west: 'false' } });
    expect(at(0, 1, 0)).toEqual({ name: 'minecraft:spruce_log', properties: { axis: 'y' } });
    expect(at(3, 2, 4)).toEqual({ name: 'minecraft:air', properties: {} });
    let count = 0;
    for (const c of region.cells) if (c !== 0) count++;
    expect(count).toBe(report.blockCount);
    expect(report.ok).toBe(true);
  });

  it('gives identical bytes from the same script, whatever order its blocks were placed in', () => {
    const one = writeLitematic(cottage(testBuild()).schematic().input);
    const two = writeLitematic(cottage(testBuild()).schematic().input);
    expect(Buffer.from(two).equals(Buffer.from(one))).toBe(true);

    const forward = testBuild();
    const backward = testBuild();
    const cells: [number, number, number][] = [];
    for (let x = 0; x < 4; x++) for (let y = 0; y < 3; y++) cells.push([x, y, 0]);
    for (const p of cells) forward.setBlock(p, p[0] % 2 === 0 ? 'cobblestone' : 'spruce_planks');
    for (const p of [...cells].reverse()) backward.setBlock(p, p[0] % 2 === 0 ? 'cobblestone' : 'spruce_planks');
    expect(Buffer.from(writeLitematic(backward.schematic().input)).equals(Buffer.from(writeLitematic(forward.schematic().input)))).toBe(true);
  });

  it('refuses to save nothing', () => {
    expect(() => testBuild().schematic()).toThrow(/Nothing is placed yet/);
  });

  it('rejects a Palette naming a Family that does not exist', () => {
    expect(() => testBuild({ palette: { families: ['spruce', 'sprice'] } })).toThrow(/lists "sprice", which is not a Family/);
  });
});
