import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildVolume, parseLitematic } from '../schematic/index.ts';
import { computeLight } from './engine.ts';
import { buildLightTables } from './tables.ts';

const samples = fileURLToPath(new URL('../../../samples/', import.meta.url));
const FILES = { mossfarm: `${samples}mossfarm/mossfarm.litematic`, mis012: `${samples}local/mis012/mis012.litematic` };

describe.each(Object.entries(FILES))('lighting %s', (name, path) => {
  it.skipIf(!existsSync(path))('gives sane levels', () => {
    const volume = buildVolume(parseLitematic(readFileSync(path)));
    const tables = buildLightTables(volume.states);
    const start = performance.now();
    const light = computeLight({ size: volume.size, cells: volume.cells, ...tables });
    const ms = performance.now() - start;

    let air = 0, open = 0, dark = 0, emitters = 0, maxBlock = 0;
    volume.cells.forEach((state, i) => {
      if (tables.emission[state]! > 0) emitters++;
      maxBlock = Math.max(maxBlock, light.block[i]!);
      if (!volume.states[state]!.name.endsWith(':air')) return;
      air++;
      if (light.sky[i] === 15) open++;
      if (light.sky[i] === 0 && light.block[i] === 0) dark++;
    });
    const [sx, sy, sz] = volume.size;
    console.log(
      `${name}: ${sx}×${sy}×${sz} = ${volume.cells.length} cells, ${volume.states.length} states, ${ms.toFixed(1)} ms; ` +
        `air ${air}: sky 15 ${open}, dark ${dark}; emitters ${emitters}, max block light ${maxBlock}`,
    );

    // The layer above the volume and every air cell in the top row see the sky.
    for (let z = 0; z < sz; z++)
      for (let x = 0; x < sx; x++) {
        expect(light.skyAt(x, sy, z)).toBe(15);
        const top = x + z * sx + (sy - 1) * sx * sz;
        const s = volume.cells[top]!;
        if (tables.dampening[s] === 0 && tables.occlusion[s] === 0) expect(light.sky[top]).toBe(15);
      }
    expect(maxBlock).toBeLessThanOrEqual(15);
    if (emitters > 0) expect(maxBlock).toBeGreaterThan(0);
  });
});
