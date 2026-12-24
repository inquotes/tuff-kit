/** A small synthetic block catalog and Build for tests: no client jar needed. */

import type { Catalog, CatalogBlock, CatalogFamily, Shape } from '../../renderer/src/core/catalog/index.ts';
import type { Brief, Palette } from '../../renderer/src/core/workspace/index.ts';
import { Build } from './build.ts';

type Props = Record<string, readonly string[]>;

const FACING = ['east', 'north', 'south', 'west'];
const STAIRS: Props = { facing: FACING, half: ['bottom', 'top'], shape: ['inner_left', 'inner_right', 'outer_left', 'outer_right', 'straight'] };
const SLAB: Props = { type: ['bottom', 'double', 'top'] };
const FENCE: Props = { north: ['true'], east: ['true'], south: ['true'], west: ['true'] };
const PANE: Props = { north: ['true', 'false'], east: ['true', 'false'], south: ['true', 'false'], west: ['true', 'false'] };
const WALL: Props = { up: ['true'], north: ['low', 'tall'], east: ['low', 'tall'], south: ['low', 'tall'], west: ['low', 'tall'] };
const GATE: Props = { facing: FACING, in_wall: ['false', 'true'], open: ['false', 'true'] };
const DOOR: Props = { facing: FACING, half: ['lower', 'upper'], hinge: ['left', 'right'], open: ['false', 'true'] };
const AXIS: Props = { axis: ['x', 'y', 'z'] };

interface Spec {
  readonly id: string;
  readonly family: string;
  readonly shape: Shape;
  readonly value: number;
  readonly props?: Props;
  readonly base?: string;
}

const SPECS: readonly Spec[] = [
  { id: 'air', family: 'air', shape: 'other', value: 0 },
  { id: 'spruce_planks', family: 'spruce', shape: 'full', value: 38.5 },
  { id: 'spruce_log', family: 'spruce', shape: 'pillar', value: 17.3, props: AXIS },
  { id: 'stripped_spruce_log', family: 'spruce', shape: 'pillar', value: 40, props: AXIS },
  { id: 'spruce_stairs', family: 'spruce', shape: 'stairs', value: 38.5, props: STAIRS, base: 'spruce_planks' },
  { id: 'spruce_slab', family: 'spruce', shape: 'slab', value: 38.5, props: SLAB, base: 'spruce_planks' },
  { id: 'spruce_fence', family: 'spruce', shape: 'fence', value: 38.5, props: FENCE, base: 'spruce_planks' },
  { id: 'spruce_fence_gate', family: 'spruce', shape: 'fence_gate', value: 38.5, props: GATE, base: 'spruce_planks' },
  { id: 'spruce_door', family: 'spruce', shape: 'door', value: 38.5, props: DOOR, base: 'spruce_planks' },
  { id: 'oak_planks', family: 'oak', shape: 'full', value: 56.6 },
  { id: 'oak_fence', family: 'oak', shape: 'fence', value: 56.6, props: FENCE, base: 'oak_planks' },
  { id: 'nether_bricks', family: 'nether_brick', shape: 'full', value: 10.4 },
  { id: 'nether_brick_fence', family: 'nether_brick', shape: 'fence', value: 10.4, props: FENCE, base: 'nether_bricks' },
  { id: 'cobblestone', family: 'cobblestone', shape: 'full', value: 53.3 },
  { id: 'mossy_cobblestone', family: 'cobblestone', shape: 'full', value: 48.7 },
  { id: 'cobblestone_stairs', family: 'cobblestone', shape: 'stairs', value: 53.3, props: STAIRS, base: 'cobblestone' },
  { id: 'mossy_cobblestone_stairs', family: 'cobblestone', shape: 'stairs', value: 48.7, props: STAIRS, base: 'mossy_cobblestone' },
  { id: 'cobblestone_slab', family: 'cobblestone', shape: 'slab', value: 53.3, props: SLAB, base: 'cobblestone' },
  { id: 'cobblestone_wall', family: 'cobblestone', shape: 'wall', value: 53.3, props: WALL, base: 'cobblestone' },
  { id: 'white_concrete', family: 'white_concrete', shape: 'full', value: 84.8 },
  { id: 'calcite', family: 'calcite', shape: 'full', value: 89 },
  { id: 'deepslate', family: 'deepslate', shape: 'pillar', value: 34.1, props: AXIS },
  { id: 'glass', family: 'glass', shape: 'full', value: 83.1 },
  { id: 'glass_pane', family: 'glass', shape: 'pane', value: 83.1, props: PANE, base: 'glass' },
  { id: 'iron_bars', family: 'iron', shape: 'bars', value: 87.8, props: PANE },
  { id: 'oak_leaves', family: 'oak_leaves', shape: 'leaves', value: 37.5 },
  { id: 'torch', family: 'torch', shape: 'other', value: 51 },
];

/** A catalog of a few Families, enough for every piece and check. */
export function testCatalog(): Catalog {
  const blocks: Record<string, CatalogBlock> = {};
  for (const s of SPECS) {
    const id = `minecraft:${s.id}`;
    blocks[id] = {
      id,
      name: s.id,
      family: s.family,
      shape: s.shape,
      properties: s.props ?? {},
      color: '#808080',
      value: s.value,
      hue: 0,
      chroma: 0,
      busy: 0.2,
      coverage: 1,
      texture: null,
      sampled: 'model',
      ...(s.base === undefined ? {} : { base: `minecraft:${s.base}` }),
    };
  }
  for (const s of SPECS) {
    if (s.base === undefined) continue;
    const base = blocks[`minecraft:${s.base}`]!;
    blocks[base.id] = { ...base, variants: { ...base.variants, [s.shape]: `minecraft:${s.id}` } };
  }
  const families: Record<string, CatalogFamily> = {};
  for (const s of SPECS) {
    const id = `minecraft:${s.id}`;
    const f = families[s.family];
    const shapes: Partial<Record<Shape, readonly string[]>> = { ...f?.shapes, [s.shape]: [...(f?.shapes[s.shape] ?? []), id].sort() };
    families[s.family] = {
      id: s.family,
      name: s.family,
      representative: f?.representative ?? id,
      color: '#808080',
      value: f?.value ?? s.value,
      hue: 0,
      chroma: 0,
      valueRange: [s.value, s.value],
      shapes,
      members: [...(f?.members ?? []), id].sort(),
    };
  }
  return { format: 1, version: 'test', families, blocks };
}

export function testBrief(overrides: Partial<Brief> = {}): Brief {
  return { name: 'cottage', palette: 'test', size: { width: 20, height: 20, depth: 20 }, style: '', references: [], body: '', ...overrides };
}

export function testPalette(overrides: Partial<Palette> = {}): Palette {
  return { name: 'test', version: '26.3', families: ['spruce', 'cobblestone', 'white_concrete', 'glass', 'oak'], strict: false, ...overrides };
}

export function testBuild(options: { brief?: Partial<Brief>; palette?: Partial<Palette>; dir?: string } = {}): Build {
  return new Build({
    catalog: testCatalog(),
    brief: testBrief(options.brief),
    palette: options.brief?.palette === '' ? undefined : testPalette(options.palette),
    dataVersion: 5023,
    ...(options.dir === undefined ? {} : { dir: options.dir }),
  });
}

/** The finished state at a position as `id[props]`, after the computed-state pass. */
export function finished(build: Build, pos: readonly [number, number, number]): Record<string, string> & { id?: string } {
  const { input, report } = build.schematic();
  const region = input.regions[0]!;
  const [w, , d] = region.size;
  const x = pos[0] - report.min[0];
  const y = pos[1] - report.min[1];
  const z = pos[2] - report.min[2];
  const index = region.cells![x + z * w + y * w * d]!;
  const state = region.states[index]!;
  return { id: state.name.replace(/^minecraft:/, ''), ...state.properties };
}
