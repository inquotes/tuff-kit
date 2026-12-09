// Every item definition in the real 26.3 client jar evaluates and bakes in every display
// context without throwing; the ones drawn as the fallback sprite are counted by reason.
// Skipped when the jar isn't installed.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openZip } from '../assets/zip.ts';
import { BlockModelResolver } from '../blockstates/BlockModelResolver.ts';
import { createTintResolver } from '../tint/index.ts';
import { Pose } from '../builtin/boxes.ts';
import { createItemRenderer, ITEM_DISPLAY_CONTEXTS, type ItemStack } from './index.ts';

const JAR = join(homedir(), 'MultiMC/libraries/com/mojang/minecraft/26.3/minecraft-26.3-client.jar');

describe.skipIf(!existsSync(JAR))('every item of the 26.3 jar', () => {
  it('evaluates and bakes in every display context', async () => {
    const assets = openZip(new Uint8Array(readFileSync(JAR)), 'jar');
    const renderer = createItemRenderer({ resolver: new BlockModelResolver(assets), assets, tint: createTintResolver(assets) });
    const ids = assets
      .list('assets/minecraft/items/')
      .map((p) => /^assets\/minecraft\/items\/(.+)\.json$/.exec(p)?.[1])
      .filter((id): id is string => id !== undefined);
    expect(ids.length).toBeGreaterThan(1600);
    const reasons = new Map<string, string[]>();
    const empty: string[] = [];
    const bad: string[] = [];
    const start = performance.now();
    for (const id of ids) {
      const stack: ItemStack = { id: `minecraft:${id}`, count: 1, components: {} };
      for (const display of ITEM_DISPLAY_CONTEXTS) {
        const quads = renderer.bake(stack, display, Pose.IDENTITY);
        for (const q of quads) if (q.positions.length !== 12 || !Array.from(q.positions).every(Number.isFinite)) bad.push(id);
        const { fallbacks } = renderer.inspect(stack, display);
        for (const why of fallbacks) {
          const key = why.replace(/minecraft:[a-z0-9_/]+/g, '…');
          if (!reasons.has(key)) reasons.set(key, []);
          if (!reasons.get(key)!.includes(id)) reasons.get(key)!.push(id);
        }
        if (quads.length === 0 && display === 'fixed') empty.push(id);
      }
      expect(renderer.textures(stack).length).toBeGreaterThanOrEqual(0);
    }
    const ms = performance.now() - start;
    const report = [...reasons].map(([why, items]) => `${items.length} × ${why}: ${items.slice(0, 8).join(', ')}`);
    console.info(`items: ${ids.length} definitions × ${ITEM_DISPLAY_CONTEXTS.length} contexts in ${Math.round(ms)} ms`);
    console.info(`fallbacks:\n  ${report.join('\n  ') || 'none'}`);
    console.info(`draw nothing in 'fixed': ${empty.length} (${empty.join(', ')})`);
    expect(bad).toEqual([]);
    expect(empty).toEqual(['air']);
    // Only `air` (no definition-backed geometry) may draw nothing; nothing but known reasons falls back.
    for (const why of reasons.keys()) expect(why).toMatch(/end_cube|no item definition/);
    // Every texture an item draws is a file of the jar or a run-time image (trims, patterns, skins).
    const trimmed: ItemStack = { id: 'minecraft:diamond_chestplate', count: 1, components: { 'minecraft:trim': { material: 'minecraft:gold', pattern: 'minecraft:sentry' } } };
    const prepared = await renderer.prepare([...ids.map((id) => ({ id: `minecraft:${id}`, count: 1, components: {} })), trimmed]);
    expect(prepared.images.has('minecraft:trims/items/chestplate_trim_gold')).toBe(true);
    const absent = [...prepared.textures].filter((t) => {
      if (prepared.images.has(t)) return false;
      const [ns, path] = t.includes(':') ? t.split(':') : ['minecraft', t];
      return !assets.has(`assets/${ns}/textures/${path}.png`);
    });
    expect(absent).toEqual([]);
  }, 120_000);
});
