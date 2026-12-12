// The three hard checks, each passing and failing when it should.
import { describe, expect, it } from 'vitest';
import { testBuild } from './testing.ts';

const check = (b: ReturnType<typeof testBuild>, name: string) => b.schematic().report.checks.find((c) => c.name === name)!;

describe('palette check', () => {
  it("passes when every block is from the Palette's Families, whatever their shape", () => {
    const b = testBuild({ palette: { families: ['spruce', 'cobblestone'], strict: true } });
    b.fill([0, 0, 0], [2, 0, 0], 'cobblestone');
    b.setBlock([0, 1, 0], 'spruce_stairs');
    b.setBlock([1, 1, 0], 'cobblestone_wall');
    b.setBlock([2, 1, 0], 'air');
    expect(check(b, 'palette')).toMatchObject({ ok: true, message: expect.stringMatching(/every block is from the test Palette/) });
  });

  it('fails other Families when strict, naming them with counts', () => {
    const b = testBuild({ palette: { families: ['cobblestone'], strict: true } });
    b.fill([0, 0, 0], [2, 0, 0], 'cobblestone');
    b.fill([0, 1, 0], [1, 1, 0], 'glass_pane');
    b.setBlock([2, 1, 0], 'spruce_planks');
    const c = check(b, 'palette');
    expect(c.ok).toBe(false);
    expect(c.message).toMatch(/strict: true allows none\): glass 2, spruce 1/);
    expect(b.schematic().report.ok).toBe(false);
  });

  it('lets other Families through as bridging blocks when not strict, listing them', () => {
    const b = testBuild({ palette: { families: ['cobblestone'], strict: false } });
    b.fill([0, 0, 0], [2, 0, 0], 'cobblestone');
    b.setBlock([0, 1, 0], 'glass');
    const c = check(b, 'palette');
    expect(c).toMatchObject({ ok: true });
    expect(c.message).toMatch(/bridging blocks .*strict: false\): glass 1/);
  });
});

describe('size check', () => {
  it('checks only the supplied axes, including overhangs', () => {
    const b = testBuild({ brief: { size: { width: 19, depth: 20 } } });
    b.fill([0, 0, 0], [18, 30, 19], 'cobblestone');
    expect(check(b, 'size')).toMatchObject({ ok: true, message: expect.stringContaining('19 x auto x 20') });
    b.setBlock([19, 30, 0], 'cobblestone');
    expect(check(b, 'size')).toMatchObject({ ok: false, message: expect.stringContaining('width 20 > 19') });
  });

  it('passes at exactly the limit and fails one over, naming the axis and its range', () => {
    const b = testBuild({ brief: { size: { width: 3, height: 2, depth: 4 } } });
    b.fill([-1, 5, 10], [1, 6, 13], 'cobblestone');
    expect(check(b, 'size')).toMatchObject({ ok: true, message: expect.stringMatching(/^3 x 2 x 4 .* fits/) });
    b.setBlock([-1, 5, 14], 'cobblestone');
    const c = check(b, 'size');
    expect(c.ok).toBe(false);
    expect(c.message).toMatch(/depth 5 > 4 \(z 10\.\.14\)/);
    expect(c.message).not.toMatch(/width/);
  });

  it('measures the overhang and everything else placed, never rotating the Build', () => {
    const b = testBuild({ brief: { size: { width: 5, height: 9, depth: 3 } } });
    b.fill([0, 0, 0], [2, 0, 4], 'cobblestone'); // 3 wide, 5 deep: fits only if turned, which it isn't
    expect(check(b, 'size').ok).toBe(false);
  });
});

describe('floating check', () => {
  it('passes when everything is joined to the lowest layer face to face', () => {
    const b = testBuild();
    b.fill([0, 0, 0], [0, 4, 0], 'cobblestone');
    b.fill([1, 4, 0], [3, 4, 0], 'spruce_planks'); // an overhang held by the column
    expect(check(b, 'floating')).toMatchObject({ ok: true, message: 'nothing floating (ground: y=0)' });
  });

  it('fails a block touching only by an edge, and reports groups in script coordinates', () => {
    const b = testBuild();
    b.fill([0, 0, 0], [2, 0, 0], 'cobblestone');
    b.setBlock([3, 1, 0], 'cobblestone'); // diagonal to (2,0,0): an edge, not a face
    b.fill([0, 5, 5], [1, 5, 5], 'spruce_planks');
    const c = check(b, 'floating');
    expect(c.ok).toBe(false);
    expect(c.message).toMatch(/^3 blocks are not joined to the ground \(y=0\)/);
    expect(c.message).toContain('1 block at (3, 1, 0)');
    expect(c.message).toContain('2 blocks in (0, 5, 5)..(1, 5, 5)');
  });

  it('counts the lowest placed layer as the ground, wherever it is', () => {
    const b = testBuild();
    b.fill([0, -3, 0], [0, 2, 0], 'cobblestone');
    expect(check(b, 'floating')).toMatchObject({ ok: true, message: 'nothing floating (ground: y=-3)' });
  });
});
