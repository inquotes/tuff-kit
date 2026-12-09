import { describe, expect, it } from 'vitest';
import { lightmapColor, lightmapTexel } from './lightmap.ts';

const close = (actual: readonly number[], expected: readonly number[]): void =>
  expected.forEach((e, i) => expect(actual[i]).toBeCloseTo(e, 3));

describe('lightmap', () => {
  it('matches the game shader at noon with default brightness', () => {
    close(lightmapTexel(0, 0), [0.0935, 0.0935, 0.0935]); // ambient only
    close(lightmapTexel(0, 15), [1, 1, 1]);
    close(lightmapTexel(15, 0), [1, 1, 1]);
    close(lightmapTexel(0, 7), [0.423, 0.423, 0.423]);
    close(lightmapTexel(7, 0), [0.5185, 0.4502, 0.3171]); // torchlight is warm at middling levels
    close(lightmapTexel(14, 0), [1, 1, 0.969]);
    close(lightmapTexel(10, 10), [0.9193, 0.8489, 0.7118]);
  });

  it('brightens with the gamma setting', () => {
    expect(lightmapTexel(0, 7, { gamma: 0 })[0]).toBeLessThan(lightmapTexel(0, 7)[0]);
    expect(lightmapTexel(0, 7, { gamma: 1 })[0]).toBeGreaterThan(lightmapTexel(0, 7)[0]);
  });

  it('blends whole-level texels for fractional levels, like the linear sampler', () => {
    close(lightmapColor(7, 0), lightmapTexel(7, 0));
    const a = lightmapTexel(7, 3), b = lightmapTexel(8, 3);
    close(lightmapColor(7.25, 3), [0, 1, 2].map((k) => a[k]! * 0.75 + b[k]! * 0.25));
    close(lightmapColor(20, -2), lightmapTexel(15, 0));
  });
});
