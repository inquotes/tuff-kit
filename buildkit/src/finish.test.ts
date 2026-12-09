// The computed-state pass: what the game would work out for a player, checked on a synthetic catalog.
import { describe, expect, it } from 'vitest';
import { finished, testBuild } from './testing.ts';

describe('stairs shapes', () => {
  it('makes outer corners where stairs meet around a platform, and keeps straight runs straight', () => {
    const b = testBuild();
    b.fill([1, 0, 1], [3, 0, 3], 'cobblestone');
    for (let x = 0; x <= 4; x++) {
      b.setBlock([x, 0, 0], 'spruce_stairs[facing=south]');
      b.setBlock([x, 0, 4], 'spruce_stairs[facing=north]');
    }
    for (let z = 1; z <= 3; z++) {
      b.setBlock([0, 0, z], 'spruce_stairs[facing=east]');
      b.setBlock([4, 0, z], 'spruce_stairs[facing=west]');
    }
    expect(finished(b, [2, 0, 0])).toMatchObject({ facing: 'south', shape: 'straight', half: 'bottom' });
    // Facing south, the stair to the south… is none; the one in front (facing) direction decides.
    expect(finished(b, [0, 0, 0]).shape).toMatch(/^outer_/);
    expect(finished(b, [4, 0, 0]).shape).toMatch(/^outer_/);
    expect(finished(b, [0, 0, 4]).shape).toMatch(/^outer_/);
    expect(finished(b, [4, 0, 4]).shape).toMatch(/^outer_/);
    // The corner on the north-west: facing south, the stair west-facing… sits at (0,0,1), in front of it.
    expect(finished(b, [0, 0, 0]).shape).toBe('outer_left');
    expect(finished(b, [4, 0, 0]).shape).toBe('outer_right');
  });

  it('makes inner corners where stairs face outward around a pit', () => {
    const b = testBuild();
    for (let x = 0; x <= 4; x++) {
      b.setBlock([x, 0, 0], 'spruce_stairs[facing=north]');
      b.setBlock([x, 0, 4], 'spruce_stairs[facing=south]');
    }
    for (let z = 1; z <= 3; z++) {
      b.setBlock([0, 0, z], 'spruce_stairs[facing=west]');
      b.setBlock([4, 0, z], 'spruce_stairs[facing=east]');
    }
    expect(finished(b, [0, 0, 0]).shape).toBe('inner_left');
    expect(finished(b, [4, 0, 0]).shape).toBe('inner_right');
    expect(finished(b, [2, 0, 0]).shape).toBe('straight');
  });

  it('only joins stairs of the same half, and keeps a shape the script gave', () => {
    const b = testBuild();
    b.setBlock([0, 0, 0], 'spruce_stairs[facing=south]');
    b.setBlock([0, 0, 1], 'spruce_stairs[facing=east,half=top]');
    b.setBlock([5, 0, 0], 'spruce_stairs[facing=south,shape=inner_left]');
    expect(finished(b, [0, 0, 0]).shape).toBe('straight');
    expect(finished(b, [5, 0, 0]).shape).toBe('inner_left');
  });
});

describe('fences, panes and bars', () => {
  it('joins a fence line, leaves a lone post bare, and joins full faces but not slabs', () => {
    const b = testBuild();
    b.fill([0, 0, 0], [2, 0, 0], 'spruce_fence');
    b.setBlock([5, 0, 5], 'spruce_fence');
    b.setBlock([3, 0, 0], 'cobblestone');
    b.setBlock([2, 0, 1], 'cobblestone_slab');
    expect(finished(b, [1, 0, 0])).toMatchObject({ east: 'true', west: 'true', north: 'false', south: 'false' });
    expect(finished(b, [0, 0, 0])).toMatchObject({ east: 'true', west: 'false' });
    expect(finished(b, [2, 0, 0])).toMatchObject({ east: 'true', west: 'true', south: 'false' });
    expect(finished(b, [5, 0, 5])).toMatchObject({ north: 'false', east: 'false', south: 'false', west: 'false' });
  });

  it('joins wooden fences to each other but not to nether brick, and joins a gate only in line', () => {
    const b = testBuild();
    b.setBlock([0, 0, 0], 'spruce_fence');
    b.setBlock([1, 0, 0], 'oak_fence');
    b.setBlock([2, 0, 0], 'nether_brick_fence');
    b.setBlock([0, 0, 1], 'spruce_fence_gate[facing=north]'); // its hinges are east-west: not in line with a fence to its north
    b.setBlock([3, 0, 0], 'spruce_fence_gate[facing=north]'); // east of the nether brick fence: in line
    expect(finished(b, [0, 0, 0])).toMatchObject({ east: 'true', south: 'false' });
    expect(finished(b, [1, 0, 0])).toMatchObject({ west: 'true', east: 'false' });
    expect(finished(b, [2, 0, 0])).toMatchObject({ west: 'false', east: 'true' });
  });

  it('joins panes to panes, bars, walls and full faces, never to fences', () => {
    const b = testBuild();
    b.fill([0, 0, 0], [2, 0, 0], 'glass_pane');
    b.setBlock([3, 0, 0], 'iron_bars');
    b.setBlock([0, 0, 1], 'glass');
    b.setBlock([1, 0, 1], 'spruce_fence');
    b.setBlock([2, 0, -1], 'cobblestone_wall');
    b.setBlock([0, 0, -1], 'oak_leaves');
    expect(finished(b, [0, 0, 0])).toMatchObject({ east: 'true', west: 'false', south: 'true', north: 'false' });
    expect(finished(b, [1, 0, 0])).toMatchObject({ south: 'false' });
    expect(finished(b, [2, 0, 0])).toMatchObject({ east: 'true', north: 'true' });
    expect(finished(b, [3, 0, 0])).toMatchObject({ west: 'true' });
  });
});

describe('walls', () => {
  it('runs low with no post along a straight line, with posts at the ends and corners', () => {
    const b = testBuild();
    b.fill([0, 0, 0], [4, 0, 0], 'cobblestone_wall');
    b.fill([4, 0, 1], [4, 0, 2], 'cobblestone_wall');
    expect(finished(b, [2, 0, 0])).toMatchObject({ east: 'low', west: 'low', north: 'none', south: 'none', up: 'false' });
    expect(finished(b, [0, 0, 0])).toMatchObject({ east: 'low', west: 'none', up: 'true' });
    expect(finished(b, [4, 0, 0])).toMatchObject({ west: 'low', south: 'low', up: 'true' });
  });

  it('goes tall under a full block, raises a post under a torch, and stands alone as a post', () => {
    const b = testBuild();
    b.fill([0, 0, 0], [2, 0, 0], 'cobblestone_wall');
    b.setBlock([1, 1, 0], 'cobblestone');
    b.fill([0, 0, 5], [2, 0, 5], 'cobblestone_wall');
    b.setBlock([1, 1, 5], 'torch');
    b.setBlock([8, 0, 8], 'cobblestone_wall');
    expect(finished(b, [1, 0, 0])).toMatchObject({ east: 'tall', west: 'tall', up: 'false' });
    expect(finished(b, [1, 0, 5])).toMatchObject({ east: 'low', west: 'low', up: 'true' });
    expect(finished(b, [8, 0, 8])).toMatchObject({ north: 'none', east: 'none', up: 'true' });
  });

  it('lowers a fence gate set between walls', () => {
    const b = testBuild();
    b.setBlock([0, 0, 0], 'cobblestone_wall');
    b.setBlock([1, 0, 0], 'spruce_fence_gate[facing=south]');
    b.setBlock([2, 0, 0], 'cobblestone_wall');
    expect(finished(b, [1, 0, 0])).toMatchObject({ in_wall: 'true', open: 'false' });
    expect(finished(b, [0, 0, 0])).toMatchObject({ east: 'low' });
  });
});

describe('doors', () => {
  it('places both halves facing in from the outside', () => {
    const b = testBuild();
    b.door([0, 0, 0], 'spruce', { outside: 'south' });
    expect(finished(b, [0, 0, 0])).toEqual({ id: 'spruce_door', facing: 'north', half: 'lower', hinge: 'left', open: 'false' });
    expect(finished(b, [0, 1, 0])).toEqual({ id: 'spruce_door', facing: 'north', half: 'upper', hinge: 'left', open: 'false' });
  });

  it('adds the upper half to a door block placed alone', () => {
    const b = testBuild();
    b.setBlock([0, 0, 0], 'spruce_door[facing=east,open=true]');
    expect(finished(b, [0, 1, 0])).toEqual({ id: 'spruce_door', facing: 'east', half: 'upper', hinge: 'left', open: 'true' });
  });

  it('hinges the second door of a pair on the right, making a double door', () => {
    const b = testBuild();
    b.door([0, 0, 0], 'spruce_door', { outside: 'south' });
    b.door([1, 0, 0], 'spruce_door', { outside: 'south' });
    expect(finished(b, [0, 0, 0]).hinge).toBe('left');
    expect(finished(b, [1, 0, 0]).hinge).toBe('right');
    expect(finished(b, [1, 1, 0]).hinge).toBe('right');
  });

  it('warns when there is no room for the upper half', () => {
    const b = testBuild();
    b.setBlock([0, 0, 0], 'spruce_door');
    b.setBlock([0, 1, 0], 'cobblestone');
    expect(b.schematic().report.warnings.join('\n')).toMatch(/no room for its upper half: \(0, 1, 0\) holds cobblestone/);
  });
});

describe('defaults', () => {
  it("fills every property the script left out with the game's default", () => {
    const b = testBuild();
    b.fill([0, 0, 0], [4, 0, 0], 'cobblestone');
    b.setBlock([0, 1, 0], 'spruce_log');
    b.setBlock([1, 1, 0], 'spruce_slab');
    b.setBlock([2, 1, 0], 'spruce_stairs');
    b.setBlock([3, 1, 0], 'spruce_fence_gate');
    expect(finished(b, [0, 1, 0])).toEqual({ id: 'spruce_log', axis: 'y' });
    expect(finished(b, [1, 1, 0])).toEqual({ id: 'spruce_slab', type: 'bottom' });
    expect(finished(b, [2, 1, 0])).toEqual({ id: 'spruce_stairs', facing: 'north', half: 'bottom', shape: 'straight' });
    expect(finished(b, [3, 1, 0])).toEqual({ id: 'spruce_fence_gate', facing: 'north', in_wall: 'false', open: 'false' });
  });
});
