import { describe, expect, it } from 'vitest';
import type { Sound, Theme } from './orbitFinish.ts';
import { chooseTheme, renderMusic } from './orbitMusic.ts';

const themes: Theme[] = ['meadow', 'dusk', 'drift', 'ancient', 'workshop'];
const sound: Sound = { music: 'auto', variation: 1, volume: 1, ambience: 0 };
const samples = (options: Partial<Sound>, scene = 'meadow', seconds = 3) =>
  renderMusic({ ...sound, ...options }, seconds, 'windmill', scene);

function levels(channel: Float32Array) {
  let power = 0, peak = 0, step = 0;
  for (let i = 0; i < channel.length; i++) {
    const value = channel[i]!;
    power += value * value;
    peak = Math.max(peak, Math.abs(value));
    if (i) step = Math.max(step, Math.abs(value - channel[i - 1]!));
  }
  // The seam should be as smooth as an ordinary sample transition, with
  // energy on both sides (a fade to silence would also pass a step check).
  expect(Math.abs(channel[0]! - channel.at(-1)!)).toBeLessThan(step);
  for (const offset of [0, channel.length - 2400]) {
    expect(channel.subarray(offset, offset + 2400).some(x => Math.abs(x) > .01)).toBe(true);
  }
  return { power, peak };
}

describe('orbit music', () => {
  it.each(themes)('plays three distinct, level-matched stereo loops for %s', music => {
    const signatures = new Set<string>();
    for (const variation of [1, 2, 3]) {
      const [left, right] = samples({ music, variation });
      expect(left.length).toBe(3 * 48_000);
      expect(right.length).toBe(left.length);
      expect(left.some((x, i) => x !== right[i])).toBe(true);
      const l = levels(left), r = levels(right);
      expect(l.power / r.power).toBeCloseTo(1, 4);
      const rms = Math.sqrt((l.power + r.power) / (2 * left.length));
      expect(rms).toBeGreaterThan(.1);
      expect(rms).toBeLessThan(.13);
      expect(Math.max(l.peak, r.peak)).toBeLessThan(.8);
      signatures.add(left.slice(4800, 4816).join());
    }
    expect(signatures.size).toBe(3);
  });

  it('uses the Build and landscape for Auto and keeps the grid in Workshop', () => {
    expect(chooseTheme('mill', 'grid')).toBe('workshop');
    expect(new Set(['a', 'b', 'c'].map(k => chooseTheme(k, 'lake')))).toEqual(new Set(['drift', 'dusk']));
    const auto = samples({ ambience: .2 }, 'lake');
    const explicit = samples({ music: chooseTheme('windmill', 'lake'), ambience: .2 }, 'lake');
    auto.forEach((channel, side) => expect(channel.every((x, i) => x === explicit[side]![i])).toBe(true));
  });

  it('leaves WAV mixing to the exporter and respects independent gain controls', () => {
    const [silent] = samples({ music: 'off' });
    expect(silent.every(x => x === 0)).toBe(true);
    const [bed] = samples({ music: 'custom', wav: new Uint8Array([1]), ambience: 1 });
    const [quiet] = samples({ volume: 0, ambience: .5 });
    expect(bed.some(x => x !== 0)).toBe(true);
    expect(bed.every((x, i) => x / 2 === quiet[i])).toBe(true);
    const [lead] = samples({ music: 'meadow' });
    const [mix] = samples({ music: 'meadow', volume: .5, ambience: .5 });
    expect(mix.every((x, i) => x === Math.fround(lead[i]! / 2 + quiet[i]!))).toBe(true);
  });

  it('keeps headroom and an uninterrupted seam through a 30 second mix', () => {
    for (const channel of samples({ music: 'drift', ambience: 1 }, 'ocean', 30)) {
      expect(channel.length).toBe(30 * 48_000);
      expect(levels(channel).peak).toBeLessThan(.97);
    }
  });
});
