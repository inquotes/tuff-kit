/**
 * Builds gallery Schematics for visual checks: rows of blocks in every orientation they come in,
 * to Render with `pnpm shot` and compare with the game.
 *
 *   node --experimental-transform-types scripts/gallery.ts <out-dir> [name…]
 *
 * (The flag is needed because some imported sources use parameter properties.)
 *
 * Writes <out-dir>/<name>.litematic for each gallery (all when none are named). Each row is one
 * block family; within a row, one orientation per position with a gap between, so every side is
 * visible. Asymmetric textures (furnace, observer, piston, glazed terracotta, command block) show
 * at a glance when an orientation is wrong.
 */

import { registerHooks } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

// The app's sources import without extensions (bundler style); let Node find the .ts files.
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (specifier.startsWith('.') && !/\.[cm]?[jt]s$/.test(specifier)) return next(`${specifier}.ts`, context);
      throw error;
    }
  },
});

const { litematic } = await import('../src/core/schematic/test-litematic');
const { nbt } = await import('../src/core/nbt/test-writer');
type Tagged = import('../src/core/nbt/test-writer').Tagged;

type Props = Record<string, string>;
interface Placed {
  x: number;
  y: number;
  z: number;
  name: string;
  properties?: Props;
}

class Gallery {
  readonly blocks: Placed[] = [];
  readonly blockEntities: { x: number; y: number; z: number; id: string; nbt: Record<string, Tagged> }[] = [];
  readonly entities: { pos: [number, number, number]; id: string; nbt: Record<string, Tagged> }[] = [];
  /** An entity at (x, y, z) (gallery coordinates; `block_pos` in `data` is given in the same coordinates). */
  entity(x: number, y: number, z: number, id: string, data: Record<string, Tagged> = {}): void {
    this.entities.push({ pos: [x, y, z], id: id.includes(':') ? id : `minecraft:${id}`, nbt: data });
  }
  /** Block entity data for the block at (x, y, z). */
  blockEntity(x: number, y: number, z: number, id: string, data: Record<string, Tagged> = {}): void {
    this.blockEntities.push({ x, y, z, id: id.includes(':') ? id : `minecraft:${id}`, nbt: data });
  }
  set(x: number, y: number, z: number, name: string, properties?: Props): void {
    this.blocks.push({ x, y, z, name: name.includes(':') ? name : `minecraft:${name}`, ...(properties && { properties }) });
  }
  /** One row along +x at (z, y): each variant 2 apart. Returns the next free z. */
  row(z: number, y: number, name: string, variants: Props[], below?: string): number {
    variants.forEach((properties, i) => {
      this.set(i * 2, y, z, name, properties);
      if (below !== undefined) this.set(i * 2, y - 1, z, below);
    });
    return z + 2;
  }
  build(): Uint8Array {
    const min = [0, 0, 0];
    const max = [0, 0, 0];
    for (const b of this.blocks) {
      for (const [a, v] of [b.x, b.y, b.z].entries()) {
        min[a] = Math.min(min[a]!, v);
        max[a] = Math.max(max[a]!, v);
      }
    }
    const size: [number, number, number] = [max[0]! - min[0]! + 1, max[1]! - min[1]! + 1, max[2]! - min[2]! + 1];
    const table: { name: string; properties?: Props }[] = [{ name: 'minecraft:air' }];
    const keys = ['minecraft:air'];
    const cells = new Uint32Array(size[0] * size[1] * size[2]);
    for (const b of this.blocks) {
      const key = `${b.name}${JSON.stringify(b.properties ?? {})}`;
      let index = keys.indexOf(key);
      if (index < 0) {
        index = table.length;
        keys.push(key);
        table.push({ name: b.name, ...(b.properties && { properties: b.properties }) });
      }
      const x = b.x - min[0]!;
      const y = b.y - min[1]!;
      const z = b.z - min[2]!;
      cells[x + z * size[0] + y * size[0] * size[2]] = index;
    }
    const blockEntities = this.blockEntities.map((e) => ({ pos: [e.x - min[0]!, e.y - min[1]!, e.z - min[2]!] as [number, number, number], id: e.id, nbt: e.nbt }));
    // Entities as Litematica saves them: `Pos` and `block_pos` relative to the Region's corner.
    const entities = this.entities.map((e) => {
      const data = { ...e.nbt };
      const bp = data['block_pos'];
      if (bp !== undefined && bp.type === 11) data['block_pos'] = nbt.intArray(Array.from(bp.value as Int32Array, (v, i) => v - min[i]!));
      return { pos: [e.pos[0] - min[0]!, e.pos[1] - min[1]!, e.pos[2] - min[2]!] as [number, number, number], id: e.id, nbt: data };
    });
    return litematic([{ name: 'gallery', position: [0, 0, 0], size, table, cells, blockEntities, entities }]);
  }
}

const HORIZONTAL = ['north', 'east', 'south', 'west'];
const ALL = ['down', 'up', 'north', 'south', 'west', 'east'];
const each = (key: string, values: string[], extra: Props = {}): Props[] => values.map((v) => ({ [key]: v, ...extra }));

const galleries: Record<string, () => Gallery> = {
  /** Asymmetric full blocks in every facing, and axis blocks. */
  orientation() {
    const g = new Gallery();
    let z = 0;
    z = g.row(z, 0, 'furnace', each('facing', HORIZONTAL, { lit: 'false' }));
    z = g.row(z, 0, 'observer', each('facing', ALL, { powered: 'false' }));
    z = g.row(z, 0, 'piston', each('facing', ALL, { extended: 'false' }));
    z = g.row(z, 0, 'sticky_piston', each('facing', ALL, { extended: 'false' }));
    z = g.row(z, 0, 'command_block', each('facing', ALL, { conditional: 'false' }));
    z = g.row(z, 0, 'dispenser', each('facing', ALL, { triggered: 'false' }));
    z = g.row(z, 0, 'barrel', each('facing', ALL, { open: 'false' }));
    z = g.row(z, 0, 'magenta_glazed_terracotta', each('facing', HORIZONTAL));
    z = g.row(z, 0, 'orange_glazed_terracotta', each('facing', HORIZONTAL));
    z = g.row(z, 0, 'carved_pumpkin', each('facing', HORIZONTAL));
    z = g.row(z, 0, 'chiseled_bookshelf', each('facing', HORIZONTAL, { slot_0_occupied: 'true', slot_1_occupied: 'false', slot_2_occupied: 'false', slot_3_occupied: 'true', slot_4_occupied: 'false', slot_5_occupied: 'false' }));
    z = g.row(z, 0, 'oak_log', each('axis', ['x', 'y', 'z']));
    z = g.row(z, 0, 'hay_block', each('axis', ['x', 'y', 'z']));
    z = g.row(z, 0, 'quartz_pillar', each('axis', ['x', 'y', 'z']));
    z = g.row(z, 0, 'basalt', each('axis', ['x', 'y', 'z']));
    ['crafting_table', 'bookshelf', 'tnt', 'jukebox', 'loom', 'smithing_table', 'fletching_table', 'cartography_table'].forEach((name, i) => g.set(i * 2, 0, z, name));
    return g;
  },

  /** Stairs in every facing/half/shape, slabs, and stairs against full blocks. */
  stairs() {
    const g = new Gallery();
    const shapes = ['straight', 'inner_left', 'inner_right', 'outer_left', 'outer_right'];
    let z = 0;
    for (const half of ['bottom', 'top']) {
      for (const shape of shapes) z = g.row(z, 0, 'oak_stairs', each('facing', HORIZONTAL, { half, shape, waterlogged: 'false' }));
    }
    z = g.row(z, 0, 'stone_brick_stairs', each('facing', HORIZONTAL, { half: 'bottom', shape: 'straight', waterlogged: 'false' }));
    z = g.row(z, 0, 'oak_slab', each('type', ['bottom', 'top', 'double'], { waterlogged: 'false' }));
    // Slab on slab, stairs backed by and fronted by full blocks (culling).
    g.set(0, 0, z, 'stone_slab', { type: 'bottom', waterlogged: 'false' });
    g.set(0, 1, z, 'stone_slab', { type: 'bottom', waterlogged: 'false' });
    g.set(2, 0, z, 'stone_slab', { type: 'top', waterlogged: 'false' });
    g.set(2, 1, z, 'stone_slab', { type: 'bottom', waterlogged: 'false' });
    g.set(4, 0, z, 'stone_brick_stairs', { facing: 'east', half: 'bottom', shape: 'straight', waterlogged: 'false' });
    g.set(5, 0, z, 'glass');
    g.set(7, 0, z, 'stone_brick_stairs', { facing: 'west', half: 'bottom', shape: 'straight', waterlogged: 'false' });
    g.set(8, 0, z, 'stone');
    return g;
  },

  /** Doors, trapdoors, fence gates, fences, walls, panes and bars. */
  openings() {
    const g = new Gallery();
    let z = 0;
    for (const hinge of ['left', 'right']) {
      for (const open of ['false', 'true']) {
        HORIZONTAL.forEach((facing, i) => {
          g.set(i * 2, 0, z, 'oak_door', { facing, hinge, open, half: 'lower', powered: 'false' });
          g.set(i * 2, 1, z, 'oak_door', { facing, hinge, open, half: 'upper', powered: 'false' });
          g.set(i * 2 + 8, 0, z, 'iron_door', { facing, hinge, open, half: 'lower', powered: 'false' });
          g.set(i * 2 + 8, 1, z, 'iron_door', { facing, hinge, open, half: 'upper', powered: 'false' });
        });
        z += 2;
      }
    }
    for (const half of ['bottom', 'top']) {
      for (const open of ['false', 'true']) {
        z = g.row(z, 0, 'spruce_trapdoor', each('facing', HORIZONTAL, { half, open, powered: 'false', waterlogged: 'false' }));
      }
    }
    for (const open of ['false', 'true']) z = g.row(z, 0, 'oak_fence_gate', each('facing', HORIZONTAL, { open, in_wall: 'false', powered: 'false' }));
    // A fence line touching a block, and a wall line with a post.
    for (let x = 0; x < 5; x++) {
      g.set(x, 0, z, 'oak_fence', { north: 'false', south: 'false', west: x > 0 ? 'true' : 'false', east: 'true', waterlogged: 'false' });
      g.set(x, 0, z + 2, 'cobblestone_wall', { north: 'none', south: 'none', west: x > 0 ? 'low' : 'none', east: x < 4 ? 'low' : 'none', up: x === 0 || x === 4 ? 'true' : 'false', waterlogged: 'false' });
      g.set(x, 0, z + 4, 'glass_pane', { north: 'false', south: 'false', west: x > 0 ? 'true' : 'false', east: x < 4 ? 'true' : 'false', waterlogged: 'false' });
      g.set(x, 0, z + 6, 'iron_bars', { north: 'false', south: 'false', west: x > 0 ? 'true' : 'false', east: x < 4 ? 'true' : 'false', waterlogged: 'false' });
      g.set(x, 0, z + 8, 'red_stained_glass_pane', { north: 'false', south: 'false', west: x > 0 ? 'true' : 'false', east: x < 4 ? 'true' : 'false', waterlogged: 'false' });
    }
    g.set(5, 0, z, 'oak_planks');
    g.set(6, 0, z + 2, 'cobblestone_wall', { north: 'tall', south: 'none', west: 'none', east: 'none', up: 'true', waterlogged: 'false' });
    g.set(6, 1, z + 2, 'cobblestone_wall', { north: 'none', south: 'none', west: 'none', east: 'none', up: 'true', waterlogged: 'false' });
    g.set(6, 0, z + 1, 'stone');
    return g;
  },

  /** Small and attached things: torches, buttons, levers, rails, redstone, signs, beds, plants. */
  small() {
    const g = new Gallery();
    let z = 0;
    // A row of stone posts to hang wall things on: each wall thing sits on the side of a stone block.
    const wall = (x: number, name: string, facing: string, props: Props = {}) => {
      const [dx, dz] = { north: [0, 1], south: [0, -1], west: [1, 0], east: [-1, 0] }[facing]!;
      g.set(x, 1, z, name, { facing, ...props });
      g.set(x + dx!, 1, z + dz!, 'stone');
    };
    g.set(0, 0, z, 'torch');
    g.set(2, 0, z, 'redstone_torch', { lit: 'true' });
    g.set(4, 0, z, 'soul_torch');
    z += 3;
    HORIZONTAL.forEach((facing, i) => wall(i * 3, 'wall_torch', facing));
    z += 3;
    for (const face of ['floor', 'ceiling']) {
      g.row(z, face === 'floor' ? 0 : 2, 'stone_button', each('facing', HORIZONTAL, { face, powered: 'false' }), undefined);
      g.row(z + 2, face === 'floor' ? 0 : 2, 'lever', each('facing', HORIZONTAL, { face, powered: 'false' }), undefined);
    }
    for (let x = 0; x < 8; x += 2) {
      g.set(x, 1, z, 'stone');
      g.set(x, 1, z + 2, 'stone');
    }
    z += 5;
    HORIZONTAL.forEach((facing, i) => wall(i * 3, 'stone_button', facing, { face: 'wall', powered: 'false' }));
    z += 3;
    HORIZONTAL.forEach((facing, i) => wall(i * 3, 'lever', facing, { face: 'wall', powered: 'true' }));
    z += 3;
    z = g.row(z, 1, 'rail', each('shape', ['north_south', 'east_west', 'ascending_east', 'ascending_west', 'ascending_north', 'ascending_south', 'south_east', 'south_west', 'north_west', 'north_east'], { waterlogged: 'false' }), 'stone');
    z = g.row(z, 1, 'powered_rail', each('shape', ['north_south', 'east_west', 'ascending_east', 'ascending_north'], { powered: 'true', waterlogged: 'false' }), 'stone');
    // Redstone: a T of dust, repeaters, comparators.
    for (let x = 0; x < 5; x++) g.set(x, 1, z, 'redstone_wire', { east: x < 4 ? 'side' : 'none', west: x > 0 ? 'side' : 'none', north: 'none', south: x === 2 ? 'side' : 'none', power: String(x * 3) });
    g.set(2, 1, z + 1, 'redstone_wire', { north: 'side', south: 'none', east: 'none', west: 'none', power: '15' });
    for (let x = 0; x < 5; x++) for (const dz of [0, 1]) g.set(x, 0, z + dz, 'stone');
    z += 3;
    z = g.row(z, 1, 'repeater', each('facing', HORIZONTAL, { delay: '2', locked: 'false', powered: 'false' }), 'stone');
    z = g.row(z, 1, 'comparator', each('facing', HORIZONTAL, { mode: 'compare', powered: 'false' }), 'stone');
    z = g.row(z, 1, 'oak_sign', each('rotation', ['0', '2', '4', '6', '8', '12'], { waterlogged: 'false' }), 'stone');
    HORIZONTAL.forEach((facing, i) => wall(i * 3, 'oak_wall_sign', facing, { waterlogged: 'false' }));
    z += 3;
    z = g.row(z, 1, 'oak_hanging_sign', each('rotation', ['0', '4'], { attached: 'false', waterlogged: 'false' }));
    HORIZONTAL.forEach((facing, i) => {
      const [dx, dz] = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] }[facing]!;
      g.set(i * 4, 0, z, 'red_bed', { facing, part: 'foot', occupied: 'false' });
      g.set(i * 4 + dx!, 0, z + dz!, 'red_bed', { facing, part: 'head', occupied: 'false' });
    });
    z += 4;
    HORIZONTAL.forEach((facing, i) => wall(i * 3, 'ladder', facing, { waterlogged: 'false' }));
    z += 3;
    g.set(0, 0, z, 'lantern', { hanging: 'false', waterlogged: 'false' });
    g.set(2, 0, z, 'lantern', { hanging: 'true', waterlogged: 'false' });
    g.set(2, 1, z, 'iron_chain', { axis: 'y', waterlogged: 'false' });
    g.set(4, 0, z, 'iron_chain', { axis: 'x', waterlogged: 'false' });
    g.set(6, 0, z, 'end_rod', { facing: 'east' });
    g.set(8, 0, z, 'end_rod', { facing: 'up' });
    z += 2;
    const plants = ['dandelion', 'poppy', 'short_grass', 'fern', 'oxeye_daisy', 'oak_sapling', 'sugar_cane', 'wheat', 'brown_mushroom', 'cornflower'];
    plants.forEach((name, i) => {
      g.set(i * 2, 1, z, name, name === 'wheat' ? { age: '7' } : name === 'sugar_cane' ? { age: '0' } : name === 'oak_sapling' ? { stage: '0' } : undefined);
      g.set(i * 2, 0, z, name === 'wheat' ? 'farmland' : 'grass_block', name === 'wheat' ? { moisture: '7' } : { snowy: 'false' });
    });
    z += 2;
    g.set(0, 1, z, 'tall_grass', { half: 'lower' });
    g.set(0, 2, z, 'tall_grass', { half: 'upper' });
    g.set(2, 1, z, 'rose_bush', { half: 'lower' });
    g.set(2, 2, z, 'rose_bush', { half: 'upper' });
    g.set(4, 1, z, 'stone');
    g.set(4, 1, z + 1, 'vine', { north: 'true', south: 'false', east: 'false', west: 'false', up: 'false' });
    for (const x of [0, 2]) g.set(x, 0, z, 'grass_block', { snowy: 'false' });
    return g;
  },

  /** Rails in every shape on stone, wide apart. */
  rails() {
    const g = new Gallery();
    const shapes = ['north_south', 'east_west', 'ascending_east', 'ascending_west', 'ascending_north', 'ascending_south', 'south_east', 'south_west', 'north_west', 'north_east'];
    g.row(0, 1, 'rail', each('shape', shapes, { waterlogged: 'false' }), 'stone');
    return g;
  },

  /**
   * Load-time check: a 48×44×48 volume (101,376 blocks) of mixed full, partial, cutout and
   * translucent blocks in a hash pattern, so most faces are exposed to a different neighbour.
   */
  bulk() {
    const g = new Gallery();
    const mix: [string, Props?][] = [
      ['stone'], ['oak_planks'], ['glass'], ['oak_leaves', { distance: '1', persistent: 'true', waterlogged: 'false' }],
      ['grass_block', { snowy: 'false' }], ['oak_stairs', { facing: 'east', half: 'bottom', shape: 'straight', waterlogged: 'false' }],
      ['stone_slab', { type: 'bottom', waterlogged: 'false' }], ['red_stained_glass'], ['oak_fence', { north: 'true', south: 'false', east: 'true', west: 'false', waterlogged: 'false' }],
      ['furnace', { facing: 'north', lit: 'false' }], ['short_grass'], ['cobblestone'],
    ];
    for (let y = 0; y < 44; y++) {
      for (let z = 0; z < 48; z++) {
        for (let x = 0; x < 48; x++) {
          const h = Math.imul(x * 73856093 ^ y * 19349663 ^ z * 83492791, 0x9e3779b1) >>> 0;
          const [name, props] = mix[h % mix.length]!;
          g.set(x, y, z, name, props);
        }
      }
    }
    return g;
  },

  /** One white concrete block and one stone block, for colour checks against the texture's bytes. */
  colour() {
    const g = new Gallery();
    g.set(0, 0, 0, 'white_concrete');
    g.set(2, 0, 0, 'stone');
    g.set(4, 0, 0, 'oak_leaves', { distance: '1', persistent: 'true', waterlogged: 'false' });
    g.set(6, 0, 0, 'grass_block', { snowy: 'false' });
    return g;
  },

  /** Translucent ordering: stained glass in front of and behind blocks and other glass. */
  glass() {
    const g = new Gallery();
    for (let x = 0; x < 5; x++) for (let y = 0; y < 3; y++) g.set(x, y, 0, 'red_stained_glass');
    for (let x = 1; x < 4; x++) for (let y = 0; y < 2; y++) g.set(x, y, 2, 'blue_stained_glass');
    g.set(2, 0, 4, 'gold_block');
    for (let x = 0; x < 5; x++) for (let y = 0; y < 3; y++) g.set(x, y, 6, 'light_blue_stained_glass');
    g.set(6, 0, 3, 'ice');
    g.set(6, 1, 3, 'ice');
    g.set(8, 0, 3, 'slime_block');
    g.set(8, 1, 3, 'honey_block');
    g.set(10, 0, 3, 'tinted_glass');
    g.set(10, 1, 3, 'glass');
    return g;
  },

  /**
   * Chests: each kind as single (4 facings) and double (4 facings, halves along the facing's
   * clockwise side, as the game pairs them), and a normal chest beside a trapped one that must
   * stay two singles.
   */
  chests() {
    const g = new Gallery();
    const clockwise: Record<string, [number, number]> = { north: [1, 0], east: [0, 1], south: [-1, 0], west: [0, -1] };
    const copper = ['', 'exposed_', 'weathered_', 'oxidized_'].flatMap((stage) => [`${stage}copper_chest`, `waxed_${stage}copper_chest`]);
    let z = 0;
    for (const kind of ['chest', 'trapped_chest', 'ender_chest', ...copper]) {
      const ender = kind === 'ender_chest';
      HORIZONTAL.forEach((facing, i) => g.set(i * 2, 0, z, kind, { facing, waterlogged: 'false', ...(!ender && { type: 'single' }) }));
      if (!ender) {
        HORIZONTAL.forEach((facing, i) => {
          const [dx, dz] = clockwise[facing]!;
          const x = 10 + i * 4;
          g.set(x, 0, z, kind, { facing, type: 'left', waterlogged: 'false' });
          g.set(x + dx, 0, z + dz, kind, { facing, type: 'right', waterlogged: 'false' });
        });
      }
      z += 3;
    }
    g.set(0, 0, z, 'chest', { facing: 'south', type: 'single', waterlogged: 'false' });
    g.set(1, 0, z, 'trapped_chest', { facing: 'south', type: 'single', waterlogged: 'false' });
    g.set(3, 0, z, 'chest', { facing: 'south', type: 'single', waterlogged: 'true' });
    return g;
  },

  /** Shulker boxes in all six facings, and every colour facing up. */
  shulkers() {
    const g = new Gallery();
    let z = 0;
    z = g.row(z, 0, 'shulker_box', each('facing', ALL));
    z = g.row(z, 0, 'red_shulker_box', each('facing', ALL));
    const colours = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
    g.set(0, 0, z, 'shulker_box', { facing: 'up' });
    colours.forEach((c, i) => g.set((i + 1) * 2, 0, z, `${c}_shulker_box`, { facing: 'up' }));
    return g;
  },

  /** Bells in every attachment and facing (with something to hang from), and a conduit. */
  bells() {
    const g = new Gallery();
    const attachments = ['floor', 'ceiling', 'single_wall', 'double_wall'];
    const step: Record<string, [number, number]> = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] };
    attachments.forEach((attachment, row) => {
      HORIZONTAL.forEach((facing, i) => {
        const x = i * 4;
        const z = row * 4;
        g.set(x, 1, z, 'bell', { attachment, facing, powered: 'false' });
        if (attachment === 'floor') g.set(x, 0, z, 'stone');
        if (attachment === 'ceiling') g.set(x, 2, z, 'stone');
        const [dx, dz] = step[facing]!;
        if (attachment === 'single_wall') g.set(x + dx, 1, z + dz, 'stone');
        if (attachment === 'double_wall') {
          g.set(x + dx, 1, z + dz, 'stone');
          g.set(x - dx, 1, z - dz, 'stone');
        }
      });
    });
    g.set(18, 1, 0, 'conduit', { waterlogged: 'false' });
    g.set(18, 1, 4, 'conduit', { waterlogged: 'true' });
    return g;
  },

  /** Decorated pots in four facings: plain, with four sherds (26.3 layout), with the old list layout, with bricks. */
  pots() {
    const g = new Gallery();
    const item = (id: string) => nbt.compound({ id: nbt.string(`minecraft:${id}`), count: nbt.int(1) });
    HORIZONTAL.forEach((facing, i) => {
      const x = i * 2;
      g.set(x, 0, 0, 'decorated_pot', { facing, cracked: 'false', waterlogged: 'false' });
      g.set(x, 0, 2, 'decorated_pot', { facing, cracked: 'false', waterlogged: 'false' });
      g.blockEntity(x, 0, 2, 'decorated_pot', {
        sherds: nbt.compound({ back: nbt.string('minecraft:angler_pottery_sherd'), left: item('archer_pottery_sherd'), right: item('blade_pottery_sherd'), front: item('heart_pottery_sherd') }),
      });
      g.set(x, 0, 4, 'decorated_pot', { facing, cracked: 'false', waterlogged: 'false' });
      g.blockEntity(x, 0, 4, 'decorated_pot', {
        sherds: nbt.list(8, ['minecraft:skull_pottery_sherd', 'minecraft:brick', 'minecraft:prize_pottery_sherd', 'minecraft:howl_pottery_sherd'].map((id) => nbt.string(id))),
      });
      g.set(x, 0, 6, 'decorated_pot', { facing, cracked: 'true', waterlogged: 'false' });
      g.blockEntity(x, 0, 6, 'decorated_pot', { sherds: nbt.compound({ front: item('brick'), back: item('flow_pottery_sherd') }) });
    });
    return g;
  },

  /** Copper golem statues: every pose of every oxidation stage (and waxed), and every facing. */
  statues() {
    const g = new Gallery();
    const poses = ['standing', 'sitting', 'running', 'star'];
    let z = 0;
    for (const stage of ['', 'exposed_', 'weathered_', 'oxidized_']) {
      for (const waxed of ['', 'waxed_']) {
        z = g.row(z, 0, `${waxed}${stage}copper_golem_statue`, each('copper_golem_pose', poses, { facing: 'south', waterlogged: 'false' }));
      }
    }
    z = g.row(z, 0, 'copper_golem_statue', each('facing', HORIZONTAL, { copper_golem_pose: 'standing', waterlogged: 'false' }));
    g.row(z, 0, 'copper_golem_statue', each('facing', HORIZONTAL, { copper_golem_pose: 'star', waterlogged: 'false' }));
    return g;
  },
};

/**
 * Lighting scenes (sky light, block light, ambient occlusion). Rooms are roofed with tinted
 * glass, which blocks light like stone but can be seen through from the `top` and iso Views;
 * doorways face south, towards the `front` View.
 */
const B = (name: string) => (name.includes(':') ? name : `minecraft:${name}`);
const SLAB = (type: string, name = 'smooth_stone_slab'): [string, Props] => [name, { type, waterlogged: 'false' }];
const STAIRS = (facing: string, half = 'bottom', shape = 'straight', name = 'stone_brick_stairs'): [string, Props] => [name, { facing, half, shape, waterlogged: 'false' }];

/** A hollow box: floor, walls and roof (roof material may differ); interior x 1..w-2, z 1..d-2, y 1..h-2. */
function room(g: Gallery, x0: number, z0: number, w: number, h: number, d: number, wall: string, roof: string): void {
  for (let x = 0; x < w; x++) {
    for (let z = 0; z < d; z++) {
      for (let y = 0; y < h; y++) {
        const edge = x === 0 || z === 0 || x === w - 1 || z === d - 1;
        if (y === 0) g.set(x0 + x, y, z0 + z, wall);
        else if (y === h - 1) g.set(x0 + x, y, z0 + z, roof);
        else if (edge) g.set(x0 + x, y, z0 + z, wall);
      }
    }
  }
}

/** Removes blocks by setting air (later writes win when the Schematic is built). */
const clear = (g: Gallery, x: number, y: number, z: number) => g.set(x, y, z, 'air');

const lightGalleries: Record<string, () => Gallery> = {
  /** A closed stone room with a doorway in the south wall: light falls off inward. */
  'light-room'() {
    const g = new Gallery();
    room(g, 0, 0, 11, 5, 11, 'stone', 'tinted_glass');
    clear(g, 5, 1, 10);
    clear(g, 5, 2, 10);
    return g;
  },

  /** The same room with a torch on the floor and a wall torch, no doorway. */
  'light-torch'() {
    const g = new Gallery();
    room(g, 0, 0, 11, 5, 11, 'stone', 'tinted_glass');
    g.set(3, 1, 3, 'torch');
    g.set(8, 2, 9, 'wall_torch', { facing: 'north' });
    clear(g, 5, 1, 10);
    clear(g, 5, 2, 10);
    return g;
  },

  /** A room roofed with plain glass: sky light falls straight in. */
  'light-glassroof'() {
    const g = new Gallery();
    room(g, 0, 0, 11, 5, 11, 'stone_bricks', 'glass');
    g.set(5, 1, 5, 'crafting_table');
    return g;
  },

  /** An overhang of slabs and planks over grass: shade under it by distance to the open sky. */
  'light-overhang'() {
    const g = new Gallery();
    for (let x = 0; x < 13; x++) for (let z = 0; z < 13; z++) g.set(x, 0, z, 'grass_block', { snowy: 'false' });
    for (let x = 0; x < 13; x++) {
      for (let z = 0; z < 6; z++) g.set(x, 4, z, 'oak_planks');
      g.set(x, 4, 6, ...SLAB('top', 'oak_slab'));
    }
    for (let y = 1; y < 4; y++) for (const x of [0, 12]) g.set(x, y, 0, 'oak_log', { axis: 'y' });
    for (let x = 0; x < 13; x++) for (let y = 1; y < 4; y++) g.set(x, y, 0, 'oak_planks');
    return g;
  },

  /** Stairs and slabs in the corners of a walled floor, against walls: the classic AO trouble spots. */
  'light-corners'() {
    const g = new Gallery();
    for (let x = 0; x < 13; x++) for (let z = 0; z < 9; z++) g.set(x, 0, z, 'smooth_stone');
    for (let x = 0; x < 13; x++) for (let y = 1; y < 4; y++) g.set(x, y, 0, 'polished_andesite');
    for (let z = 0; z < 9; z++) for (let y = 1; y < 4; y++) g.set(0, y, z, 'polished_andesite');
    // Along the back wall: bottom slab, top slab, stairs facing the wall, away, sideways, inner/outer corners.
    g.set(1, 1, 1, ...STAIRS('north', 'bottom', 'inner_left'));
    g.set(2, 1, 1, ...STAIRS('north'));
    g.set(4, 1, 1, ...SLAB('bottom'));
    g.set(5, 1, 1, ...SLAB('top'));
    g.set(7, 1, 1, ...STAIRS('south'));
    g.set(9, 1, 1, ...STAIRS('east'));
    g.set(11, 1, 1, ...STAIRS('north', 'top'));
    // Along the side wall.
    g.set(1, 1, 3, ...STAIRS('west'));
    g.set(1, 1, 5, ...SLAB('bottom'));
    g.set(1, 2, 5, ...SLAB('bottom'));
    g.set(1, 1, 7, ...STAIRS('west', 'bottom', 'outer_left'));
    // Free-standing: a stair step-up, slabs beside a full block, a block on a slab.
    g.set(5, 1, 5, ...STAIRS('south'));
    g.set(5, 1, 6, ...SLAB('bottom'));
    g.set(8, 1, 5, 'stone');
    g.set(9, 1, 5, ...SLAB('bottom'));
    g.set(8, 1, 7, ...SLAB('bottom'));
    g.set(8, 2, 7, 'stone');
    g.set(11, 1, 6, 'oak_fence', { north: 'false', south: 'false', east: 'false', west: 'false', waterlogged: 'false' });
    return g;
  },

  /** A lantern hanging from the ceiling of a dark room, and one standing in an open-sided shed. */
  'light-lantern'() {
    const g = new Gallery();
    room(g, 0, 0, 9, 6, 9, 'spruce_planks', 'tinted_glass');
    g.set(4, 4, 4, 'iron_chain', { axis: 'y', waterlogged: 'false' });
    g.set(4, 3, 4, 'lantern', { hanging: 'true', waterlogged: 'false' });
    room(g, 11, 0, 7, 4, 7, 'cobblestone', 'cobblestone');
    for (let x = 12; x < 17; x++) for (let y = 1; y < 3; y++) clear(g, x, y, 6);
    g.set(14, 1, 3, 'soul_lantern', { hanging: 'false', waterlogged: 'false' });
    return g;
  },

  /** A lava pool set in stone and netherrack under a roof (lava draws once the fluid source exists; its light shows now). */
  'light-lava'() {
    const g = new Gallery();
    for (let x = 0; x < 11; x++) for (let z = 0; z < 11; z++) g.set(x, 0, z, 'netherrack');
    for (let x = 3; x < 8; x++) for (let z = 3; z < 8; z++) g.set(x, 0, z, 'lava', { level: '0' });
    room(g, 0, 0, 11, 5, 11, 'blackstone', 'tinted_glass');
    for (let x = 3; x < 8; x++) for (let z = 3; z < 8; z++) g.set(x, 0, z, 'lava', { level: '0' });
    g.set(1, 1, 1, 'magma_block');
    g.set(9, 1, 9, 'magma_block');
    return g;
  },

  /** Every common light source in its own dark cell, in a row under one roof. */
  'light-sources'() {
    const g = new Gallery();
    const sources: [string, Props?][] = [
      ['torch'], ['soul_torch'], ['redstone_torch', { lit: 'true' }], ['lantern', { hanging: 'false', waterlogged: 'false' }],
      ['soul_lantern', { hanging: 'false', waterlogged: 'false' }], ['glowstone'], ['sea_lantern'], ['jack_o_lantern', { facing: 'south' }],
      ['shroomlight'], ['ochre_froglight', { axis: 'y' }], ['redstone_lamp', { lit: 'true' }], ['campfire', { facing: 'south', lit: 'true', signal_fire: 'false', waterlogged: 'false' }],
      ['end_rod', { facing: 'up' }], ['candle', { candles: '4', lit: 'true', waterlogged: 'false' }], ['magma_block'], ['crying_obsidian'],
      ['beacon'], ['sea_pickle', { pickles: '4', waterlogged: 'false' }], ['furnace', { facing: 'south', lit: 'true' }], ['amethyst_cluster', { facing: 'up', waterlogged: 'false' }],
    ];
    // A 5 × 4 grid of 4 × 4 dark cells, each with its source in the middle.
    const cell = 5;
    room(g, 0, 0, 5 * cell + 1, 5, 4 * cell + 1, 'deepslate_tiles', 'tinted_glass');
    for (let i = 1; i < 5; i++) for (let y = 1; y < 4; y++) for (let t = 1; t < 4 * cell; t++) g.set(i * cell, y, t, 'deepslate_tiles');
    for (let j = 1; j < 4; j++) for (let y = 1; y < 4; y++) for (let t = 1; t < 5 * cell; t++) g.set(t, y, j * cell, 'deepslate_tiles');
    sources.forEach(([name, props], i) => g.set((i % 5) * cell + 2, 1, Math.floor(i / 5) * cell + 2, name, props));
    return g;
  },

  /** A small tree crown of leaves over grass, and a leaf wall against stone. */
  'light-leaves'() {
    const g = new Gallery();
    for (let x = 0; x < 13; x++) for (let z = 0; z < 11; z++) g.set(x, 0, z, 'grass_block', { snowy: 'false' });
    for (let y = 1; y < 5; y++) g.set(4, y, 5, 'oak_log', { axis: 'y' });
    const leaf = { distance: '1', persistent: 'true', waterlogged: 'false' };
    for (let x = 1; x < 8; x++) {
      for (let z = 2; z < 9; z++) {
        for (let y = 4; y < 7; y++) {
          const r = Math.abs(x - 4) + Math.abs(z - 5) + Math.abs(y - 5) * 1.5;
          if (r <= 4 && !(x === 4 && z === 5 && y === 4)) g.set(x, y, z, 'oak_leaves', leaf);
        }
      }
    }
    for (let z = 2; z < 9; z++) for (let y = 1; y < 4; y++) g.set(11, y, z, 'stone');
    for (let z = 3; z < 8; z++) for (let y = 1; y < 3; y++) g.set(10, y, z, 'birch_leaves', leaf);
    return g;
  },

  /** A winding tunnel through a block of stone, open at both ends, with one torch in its middle. */
  'light-tunnel'() {
    const g = new Gallery();
    const W = 15, H = 7, D = 21;
    for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) for (let z = 0; z < D; z++) g.set(x, y, z, (x + y + z) % 7 === 0 ? 'andesite' : 'stone');
    // The path: straight in from the south, a dog-leg east, out to the north.
    const path: [number, number][] = [];
    for (let z = D - 1; z >= 12; z--) path.push([4, z]);
    for (let x = 4; x <= 10; x++) path.push([x, 12]);
    for (let z = 12; z >= 0; z--) path.push([10, z]);
    for (const [x, z] of path) for (const dx of [0, 1]) for (let y = 1; y < 4; y++) clear(g, x + dx, y, z);
    g.set(10, 1, 12, 'torch');
    // A cave pocket with a step of slabs.
    clear(g, 7, 1, 13);
    g.set(7, 1, 11, ...SLAB('bottom', 'stone_slab'));
    return g;
  },

  /**
   * Pixel references (top-ortho View): white concrete under open sky (must come out at exactly
   * its texture colour), and white concrete in a sealed shaft under 15 layers of leaves, which
   * dim sky light to 0 but whose see-through texels line up from straight above (must come out
   * at the light map's minimum, texture × 24/255).
   */
  'light-reference'() {
    const g = new Gallery();
    g.set(0, 0, 0, 'white_concrete');
    const leaf = { distance: '1', persistent: 'true', waterlogged: 'false' };
    for (let x = 3; x < 8; x++) {
      for (let z = -2; z < 3; z++) {
        for (let y = 0; y < 19; y++) {
          const inside = x > 3 && x < 7 && z > -2 && z < 2;
          if (!inside || y === 0) g.set(x, y, z, 'stone');
          else if (y >= 3) g.set(x, y, z, 'oak_leaves', leaf);
        }
      }
    }
    g.set(5, 1, 0, 'white_concrete');
    return g;
  },
};
Object.assign(galleries, lightGalleries);

/** Block entities whose look depends on their data: sign text, banners with patterns, heads. */
const txt = (text: string, style: Record<string, Tagged> = {}): Tagged => (Object.keys(style).length === 0 ? nbt.string(text) : nbt.compound({ text: nbt.string(text), ...style }));
const signSide = (lines: Tagged[], color = 'black', glowing = false): Tagged =>
  nbt.compound({
    messages: nbt.list(lines.some((l) => l.type !== 8) ? 10 : 8, [...lines, ...Array.from({ length: 4 - lines.length }, () => nbt.string(''))].map((l) => (lines.some((m) => m.type !== 8) && l.type === 8 ? nbt.compound({ text: l }) : l))),
    color: nbt.string(color),
    has_glowing_text: nbt.byte(glowing ? 1 : 0),
  });
const signData = (front: Tagged, back?: Tagged): Record<string, Tagged> => ({ front_text: front, back_text: back ?? signSide([]), is_waxed: nbt.byte(0) });

const dataGalleries: Record<string, () => Gallery> = {
  /** Sign text: standing at several rotations, wall, hanging and wall-hanging, front and back, colours, glow, styles. */
  signs() {
    const g = new Gallery();
    const woods = ['oak', 'spruce', 'birch', 'dark_oak', 'cherry', 'crimson'];
    // Standing signs at six rotations, text on both sides.
    ['0', '2', '4', '6', '8', '12'].forEach((rotation, i) => {
      g.set(i * 2, 1, 0, `${woods[i]}_sign`, { rotation, waterlogged: 'false' });
      g.set(i * 2, 0, 0, 'stone');
      g.blockEntity(i * 2, 1, 0, 'sign', signData(signSide([nbt.string(`rotation ${rotation}`), nbt.string('Front side'), nbt.string('A line that is far too long to fit'), nbt.string('iiiiWWWW')]), signSide([nbt.string('Back side'), nbt.string(`rot ${rotation}`)])));
    });
    // Wall signs facing each way on stone, with colours and glow.
    const facings: [string, number, number][] = [['north', 0, 1], ['east', -1, 0], ['south', 0, -1], ['west', 1, 0]];
    const looks: [string, boolean][] = [['black', false], ['red', false], ['light_blue', true], ['black', true]];
    facings.forEach(([facing, dx, dz], i) => {
      const x = i * 3;
      g.set(x, 1, 4, `${woods[i]}_wall_sign`, { facing, waterlogged: 'false' });
      g.set(x + dx, 1, 4 + dz, 'stone');
      const [color, glowing] = looks[i]!;
      g.blockEntity(x, 1, 4, 'sign', signData(signSide([nbt.string(facing.toUpperCase()), nbt.string(color), nbt.string(glowing ? 'glowing' : 'plain'), nbt.string('Wall sign')], color, glowing)));
    });
    // Styled runs: colours, bold, italic, underline, strikethrough, extra, legacy codes.
    g.set(0, 1, 8, 'oak_wall_sign', { facing: 'south', waterlogged: 'false' });
    g.set(0, 1, 7, 'stone');
    g.blockEntity(0, 1, 8, 'sign', signData(signSide([
      txt('Bold', { bold: nbt.byte(1) }),
      nbt.compound({ text: nbt.string('Red '), color: nbt.string('red'), extra: nbt.list(10, [nbt.compound({ text: nbt.string('blue'), color: nbt.string('#3355FF') })]) }),
      txt('italic under', { italic: nbt.byte(1), underlined: nbt.byte(1) }),
      nbt.string('§2green §lbold§r plain'),
    ])));
    g.set(3, 1, 8, 'birch_wall_sign', { facing: 'south', waterlogged: 'false' });
    g.set(3, 1, 7, 'stone');
    g.blockEntity(3, 1, 8, 'sign', signData(signSide([txt('Glow', { color: nbt.string('gold') }), nbt.string('ÀÉÎÕÜ àéîõü'), nbt.string('Привет Ωμέγα'), txt('strike', { strikethrough: nbt.byte(1) })], 'lime', true)));
    // Pre-1.20.5 JSON text (as 1.20–1.21.4 wrote it).
    g.set(6, 1, 8, 'spruce_wall_sign', { facing: 'south', waterlogged: 'false' });
    g.set(6, 1, 7, 'stone');
    g.blockEntity(6, 1, 8, 'sign', signData(signSide([nbt.string('{"text":"JSON text"}'), nbt.string('""'), nbt.string('["",{"text":"gray","color":"gray"}]'), nbt.string('{"translate":"block.minecraft.oak_sign"}')], 'black', false)));
    // Hanging signs at two rotations, and wall-hanging signs.
    ['0', '4', '6'].forEach((rotation, i) => {
      g.set(i * 2, 2, 11, `${woods[i]}_hanging_sign`, { rotation, attached: 'false', waterlogged: 'false' });
      g.set(i * 2, 3, 11, 'stone');
      g.blockEntity(i * 2, 2, 11, 'hanging_sign', signData(signSide([nbt.string('Hanging'), nbt.string(`rotation ${rotation}`), nbt.string('long line of hanging text'), nbt.string('end')], i === 1 ? 'yellow' : 'black', i === 1), signSide([nbt.string('Back'), nbt.string('hanging')])));
    });
    ['north', 'east'].forEach((facing, i) => {
      const x = 7 + i * 3;
      g.set(x, 2, 11, `${woods[i + 3]}_wall_hanging_sign`, { facing, waterlogged: 'false' });
      g.blockEntity(x, 2, 11, 'hanging_sign', signData(signSide([nbt.string('Wall hanging'), nbt.string(facing)]), signSide([nbt.string('Back of'), nbt.string(facing)])));
    });
    return g;
  },

  /** Banners: every colour plain, pattern stacks (26.x, inline and pre-1.20.5 forms), rotations, wall banners each way. */
  banners() {
    const g = new Gallery();
    const colours = ['white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray', 'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black'];
    colours.forEach((colour, i) => g.set(i * 2, 0, 0, `${colour}_banner`, { rotation: '0' }));
    const layer = (pattern: string, color: string) => nbt.compound({ pattern: nbt.string(`minecraft:${pattern}`), color: nbt.string(color) });
    const stacks: [string, Tagged[]][] = [
      ['white', [layer('creeper', 'green')]],
      ['red', [layer('stripe_bottom', 'yellow'), layer('stripe_top', 'yellow'), layer('circle', 'black'), layer('border', 'black')]],
      ['light_blue', [layer('gradient', 'blue'), layer('flower', 'white'), layer('curly_border', 'cyan')]],
      ['black', [layer('bricks', 'gray'), layer('skull', 'white'), layer('triangles_bottom', 'red')]],
      ['yellow', [layer('diagonal_left', 'orange'), layer('diagonal_up_right', 'red'), layer('mojang', 'black')]],
      ['white', [nbt.compound({ pattern: nbt.compound({ asset_id: nbt.string('minecraft:globe'), translation_key: nbt.string('x') }), color: nbt.string('blue') })]],
    ];
    stacks.forEach(([colour, layers], i) => {
      g.set(i * 2, 0, 3, `${colour}_banner`, { rotation: '0' });
      g.blockEntity(i * 2, 0, 3, 'banner', { patterns: nbt.list(10, layers) });
    });
    // Pre-1.20.5: Patterns with codes and numeric colours (creeper green, half_horizontal black).
    g.set(12, 0, 3, 'cyan_banner', { rotation: '0' });
    g.blockEntity(12, 0, 3, 'banner', { Patterns: nbt.list(10, [nbt.compound({ Pattern: nbt.string('hh'), Color: nbt.int(15) }), nbt.compound({ Pattern: nbt.string('cre'), Color: nbt.int(13) })]) });
    ['2', '4', '6', '8', '12'].forEach((rotation, i) => {
      g.set(i * 2, 0, 6, 'orange_banner', { rotation });
      g.blockEntity(i * 2, 0, 6, 'banner', { patterns: nbt.list(10, [layer('stripe_left', 'black'), layer('piglin', 'white')]) });
    });
    const facings: [string, number, number][] = [['north', 0, 1], ['east', -1, 0], ['south', 0, -1], ['west', 1, 0]];
    facings.forEach(([facing, dx, dz], i) => {
      const x = i * 3;
      g.set(x, 2, 10, 'purple_wall_banner', { facing });
      g.set(x + dx, 2, 10 + dz, 'stone');
      g.blockEntity(x, 2, 10, 'banner', { patterns: nbt.list(10, [layer('cross', 'yellow'), layer('rhombus', 'white')]) });
    });
    return g;
  },

  /** Heads and skulls: every kind on the ground and on a wall, rotations, and player heads with and without profiles. */
  heads() {
    const g = new Gallery();
    const kinds = ['skeleton_skull', 'wither_skeleton_skull', 'zombie_head', 'creeper_head', 'piglin_head', 'dragon_head', 'player_head'];
    kinds.forEach((kind, i) => {
      g.set(i * 3, 0, 0, kind, { rotation: '0', powered: 'false' });
      g.set(i * 3, 0, 3, kind, { rotation: '6', powered: 'false' });
      g.set(i * 3, 1, 7, kind.replace(/_(skull|head)$/, '_wall_$1'), { facing: 'south', powered: 'false' });
      g.set(i * 3, 1, 6, 'stone');
    });
    // Wall heads facing each way.
    const facings: [string, number, number][] = [['north', 0, 1], ['east', -1, 0], ['south', 0, -1], ['west', 1, 0]];
    facings.forEach(([facing, dx, dz], i) => {
      g.set(i * 3, 1, 11, 'creeper_wall_head', { facing, powered: 'false' });
      g.set(i * 3 + dx, 1, 11 + dz, 'stone');
    });
    // Player heads: no profile, a name, an id, an offline-style name, the old SkullOwner form.
    const notch = nbt.intArray([0x069a79f4, 0x44e94726, 0xa5befca9 | 0, 0x0e38aaf5]);
    const profiles: Record<string, Tagged>[] = [
      {},
      { profile: nbt.string('jeb_') },
      { profile: nbt.compound({ id: notch }) },
      { profile: nbt.compound({ name: nbt.string('NoSuchPlayer_x9') }) },
      { SkullOwner: nbt.compound({ Name: nbt.string('Dinnerbone') }) },
    ];
    profiles.forEach((data, i) => {
      g.set(i * 3, 0, 14, 'player_head', { rotation: '0', powered: 'false' });
      g.blockEntity(i * 3, 0, 14, 'skull', data);
    });
    return g;
  },
};
Object.assign(galleries, dataGalleries);

/** Water, lava and portal surfaces: each scene a few blocks apart, open to the iso and side Views. */
const fluidGalleries: Record<string, () => Gallery> = {
  fluids() {
    const g = new Gallery();
    const water = (x: number, y: number, z: number, level = 0) => g.set(x, y, z, 'water', { level: String(level) });
    const lava = (x: number, y: number, z: number, level = 0) => g.set(x, y, z, 'lava', { level: String(level) });
    /** A basin: floor at y0 over x0..x1 × z0..z1, a one-high rim around it (`rim(x, z)` picks the block), inside left empty. */
    const basin = (x0: number, x1: number, z0: number, z1: number, y0: number, height = 1, rim: (x: number, z: number) => string = () => 'stone', floor = 'stone') => {
      for (let x = x0; x <= x1; x++) {
        for (let z = z0; z <= z1; z++) {
          g.set(x, y0, z, floor);
          if (x === x0 || x === x1 || z === z0 || z === z1) for (let y = 1; y <= height; y++) g.set(x, y0 + y, z, rim(x, z));
        }
      }
    };
    // 1. A 3 × 3 pool.
    basin(0, 4, 0, 4, 0);
    for (let x = 1; x <= 3; x++) for (let z = 1; z <= 3; z++) water(x, 1, z);
    // 2. A tank behind glass (south and east walls glass), two deep.
    basin(6, 10, 0, 4, 0, 2, (x, z) => (z === 4 || x === 10 ? 'glass' : 'stone'));
    for (let x = 7; x <= 9; x++) for (let z = 1; z <= 3; z++) for (let y = 1; y <= 2; y++) water(x, y, z);
    // 3. A stream down a staircase of stone steps, falling at each step.
    [3, 3, 2, 2, 1, 1, 0, 0].forEach((top, i) => {
      for (let y = 0; y <= top; y++) g.set(12 + i, y, 2, 'stone');
    });
    water(12, 4, 2);
    water(13, 4, 2, 1);
    water(14, 4, 2, 2);
    water(14, 3, 2, 9);
    water(15, 3, 2, 1);
    water(16, 3, 2, 2);
    water(16, 2, 2, 9);
    water(17, 2, 2, 1);
    water(18, 2, 2, 2);
    water(18, 1, 2, 9);
    water(19, 1, 2, 1);
    // 4. A stream on flat ground, levels 0–7.
    for (let i = 0; i < 8; i++) {
      g.set(12 + i, 0, 5, 'stone');
      water(12 + i, 1, 5, i);
    }
    // 5. A waterfall (falling water) into a pool.
    basin(0, 4, 7, 11, 0);
    for (let x = 1; x <= 3; x++) for (let z = 8; z <= 10; z++) water(x, 1, z);
    for (let y = 2; y <= 5; y++) water(2, y, 9, 8);
    water(2, 6, 9);
    g.set(2, 6, 8, 'stone');
    // 6. Waterlogged stairs, slab, fence and sign: alone, and in a channel of water.
    const logged = (x: number, z: number) => {
      g.set(x, 1, z, 'oak_stairs', { facing: 'east', half: 'bottom', shape: 'straight', waterlogged: 'true' });
      g.set(x + 2, 1, z, 'stone_slab', { type: 'bottom', waterlogged: 'true' });
      g.set(x + 4, 1, z, 'oak_fence', { north: 'false', south: 'false', east: 'false', west: 'false', waterlogged: 'true' });
      g.set(x + 6, 1, z, 'oak_sign', { rotation: '0', waterlogged: 'true' });
    };
    for (let x = 6; x <= 13; x++) g.set(x, 0, 8, 'stone');
    logged(6, 8);
    basin(5, 13, 10, 12, 0);
    for (let x = 6; x <= 12; x++) water(x, 1, 11);
    logged(6, 11);
    // 7. Kelp and seagrass in a sand-floored tank with a glass front.
    basin(15, 19, 7, 11, 0, 3, (_x, z) => (z === 11 ? 'glass' : 'stone'), 'sand');
    for (let x = 16; x <= 18; x++) for (let z = 8; z <= 10; z++) for (let y = 1; y <= 3; y++) water(x, y, z);
    g.set(16, 1, 9, 'kelp_plant');
    g.set(16, 2, 9, 'kelp_plant');
    g.set(16, 3, 9, 'kelp', { age: '10' });
    g.set(17, 1, 8, 'seagrass');
    g.set(18, 1, 10, 'tall_seagrass', { half: 'lower' });
    g.set(18, 2, 10, 'tall_seagrass', { half: 'upper' });
    // 8. A lava pool, and a lava fall spreading on the floor.
    basin(0, 4, 13, 17, 0);
    for (let x = 1; x <= 3; x++) for (let z = 14; z <= 16; z++) lava(x, 1, z);
    for (let x = 5; x <= 9; x++) for (let z = 13; z <= 17; z++) g.set(x, 0, z, 'stone');
    lava(7, 5, 15);
    for (let y = 1; y <= 4; y++) lava(7, y, 15, 8);
    lava(6, 1, 15, 2);
    lava(8, 1, 15, 2);
    lava(7, 1, 14, 2);
    lava(7, 1, 16, 2);
    // 9. Water next to lava.
    for (let x = 11; x <= 13; x++) g.set(x, 0, 14, 'stone');
    water(11, 1, 14);
    lava(12, 1, 14);
    // 10. A bubble column in a glass tube, water on top.
    g.set(16, 0, 15, 'soul_sand');
    for (let y = 1; y <= 3; y++) g.set(16, y, 15, 'bubble_column', { drag: 'false' });
    water(16, 4, 15);
    for (let y = 0; y <= 4; y++) for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) g.set(16 + dx, y, 15 + dz, 'glass');
    return g;
  },

  /** An end portal frame filled with portal blocks, and an end gateway between bedrock. */
  portals() {
    const g = new Gallery();
    for (let i = 1; i <= 3; i++) {
      g.set(i, 0, 0, 'end_portal_frame', { facing: 'south', eye: 'true' });
      g.set(i, 0, 4, 'end_portal_frame', { facing: 'north', eye: 'true' });
      g.set(0, 0, i, 'end_portal_frame', { facing: 'east', eye: 'true' });
      g.set(4, 0, i, 'end_portal_frame', { facing: 'west', eye: 'true' });
      for (let j = 1; j <= 3; j++) g.set(i, 0, j, 'end_portal');
    }
    g.set(7, 0, 2, 'bedrock');
    g.set(7, 1, 2, 'end_gateway');
    g.set(7, 2, 2, 'bedrock');
    g.set(9, 1, 2, 'end_gateway');
    return g;
  },
};
Object.assign(galleries, fluidGalleries);

/** An item stack as a block entity holds it (26.x layout). */
const itemTag = (slot: number, id: string, components?: Record<string, Tagged>): Tagged =>
  nbt.compound({ Slot: nbt.byte(slot), id: nbt.string(id.includes(':') ? id : `minecraft:${id}`), count: nbt.int(1), ...(components && { components: nbt.compound(components) }) });
const itemList = (ids: (string | [string, Record<string, Tagged>] | undefined)[]): Tagged =>
  nbt.list(10, ids.flatMap((entry, slot) => (entry === undefined ? [] : typeof entry === 'string' ? [itemTag(slot, entry)] : [itemTag(slot, entry[0], entry[1])])));
const bannerLayer = (pattern: string, color: string) => nbt.compound({ pattern: nbt.string(`minecraft:${pattern}`), color: nbt.string(color) });
const SHELF_WOODS = ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'dark_oak', 'mangrove', 'cherry', 'pale_oak', 'poplar', 'bamboo', 'crimson', 'warped'];
const shelfState = (facing: string): Props => ({ facing, powered: 'false', side_chain: 'unconnected', waterlogged: 'false' });

/** A broad spread of items: flat sprites, block items, tinted, special-model and component-dependent. */
const CATALOGUE: (string | [string, Record<string, Tagged>])[] = [
  'diamond_sword', 'iron_pickaxe', 'golden_axe', 'wooden_shovel', 'netherite_hoe', 'bow',
  ['crossbow', { 'minecraft:charged_projectiles': nbt.list(10, [nbt.compound({ id: nbt.string('minecraft:firework_rocket'), count: nbt.int(1) })]) }],
  'fishing_rod', 'trident', 'mace', 'spyglass', 'brush',
  'apple', 'bread', 'cooked_beef', 'golden_apple', 'enchanted_golden_apple', 'cookie', 'carrot', 'cake',
  ['leather_helmet', { 'minecraft:dyed_color': nbt.int(0xb02e26) }], 'leather_chestplate',
  ['leather_horse_armor', { 'minecraft:dyed_color': nbt.int(0x3c44aa) }],
  ['diamond_chestplate', { 'minecraft:trim': nbt.compound({ material: nbt.string('minecraft:gold'), pattern: nbt.string('minecraft:sentry') }) }],
  ['potion', { 'minecraft:potion_contents': nbt.compound({ potion: nbt.string('minecraft:swiftness') }) }],
  ['splash_potion', { 'minecraft:potion_contents': nbt.compound({ potion: nbt.string('minecraft:poison') }) }],
  ['lingering_potion', { 'minecraft:potion_contents': nbt.compound({ potion: nbt.string('minecraft:fire_resistance') }) }],
  ['tipped_arrow', { 'minecraft:potion_contents': nbt.compound({ potion: nbt.string('minecraft:healing') }) }],
  'potion', 'creeper_spawn_egg', 'pig_spawn_egg',
  'stone', 'grass_block', 'oak_stairs', 'oak_slab', 'oak_fence', 'glass', 'oak_leaves', 'torch', 'lantern',
  'chest', 'ender_chest', 'copper_chest', 'shulker_box', 'red_shulker_box',
  ['white_banner', { 'minecraft:banner_patterns': nbt.list(10, [bannerLayer('creeper', 'green'), bannerLayer('border', 'black')]) }],
  ['player_head', { 'minecraft:profile': nbt.string('jeb_') }], 'skeleton_skull', 'dragon_head',
  'shield',
  ['shield', { 'minecraft:base_color': nbt.string('red'), 'minecraft:banner_patterns': nbt.list(10, [bannerLayer('cross', 'yellow')]) }],
  'decorated_pot', 'bell', 'conduit', 'red_bed', 'copper_golem_statue',
  ['filled_map', { 'minecraft:map_color': nbt.int(0x46402e) }], 'compass', 'clock',
  ['firework_star', { 'minecraft:firework_explosion': nbt.compound({ shape: nbt.string('star'), colors: nbt.intArray([0xf0f0f0, 0x3b511a]) }) }],
  'firework_rocket', 'enchanted_book', 'book', 'writable_book', 'elytra',
  ['elytra', { 'minecraft:damage': nbt.int(431) }], 'totem_of_undying', 'ender_pearl', 'redstone', 'lever', 'oak_door',
  'sunflower', 'vine', 'lily_pad', 'bundle', 'heavy_core', 'dragon_egg', 'light', 'barrier', 'nether_star', 'experience_bottle',
];

/** Item-showing blocks: shelves, campfires, lecterns, the enchanting table, vaults, and a catalogue wall. */
const itemGalleries: Record<string, () => Gallery> = {
  /** Every wood type's shelf full; facings full and partly filled; centred and aligned to the bottom. */
  shelves() {
    const g = new Gallery();
    const mix = ['apple', 'stone', 'diamond_sword', 'oak_stairs', 'chest', 'torch', 'red_bed', 'potion', 'glass'];
    SHELF_WOODS.forEach((wood, i) => {
      g.set(i * 2, 0, 0, `${wood}_shelf`, shelfState('south'));
      g.blockEntity(i * 2, 0, 0, 'shelf', { Items: itemList([mix[i % 9], mix[(i + 1) % 9], mix[(i + 2) % 9]]), align_items_to_bottom: nbt.byte(i % 2) });
    });
    // Facings, full (z 3) and partly filled (z 6): slot 0 only, slot 1 only, slots 0 and 2.
    HORIZONTAL.forEach((facing, i) => {
      g.set(i * 3, 0, 3, 'oak_shelf', shelfState(facing));
      g.blockEntity(i * 3, 0, 3, 'shelf', { Items: itemList(['iron_pickaxe', 'stone', 'apple']), align_items_to_bottom: nbt.byte(0) });
      g.set(i * 3, 0, 6, 'spruce_shelf', shelfState(facing));
      g.blockEntity(i * 3, 0, 6, 'shelf', { Items: itemList([['bread', undefined, 'shulker_box'], [undefined, 'oak_fence'], ['clock'], ['carrot', undefined, 'player_head']][i]!), align_items_to_bottom: nbt.byte(1) });
    });
    // Empty shelf, and one with no block entity.
    g.set(13, 0, 3, 'birch_shelf', shelfState('south'));
    g.blockEntity(13, 0, 3, 'shelf', { Items: nbt.list(10, []) });
    g.set(13, 0, 6, 'birch_shelf', shelfState('south'));
    return g;
  },

  /** Campfires and soul campfires in each facing with 1–4 items. */
  campfires() {
    const g = new Gallery();
    const food = ['beef', 'cod', 'potato', 'chicken'];
    HORIZONTAL.forEach((facing, i) => {
      [1, 2, 3, 4].forEach((n, j) => {
        const name = j % 2 === 0 ? 'campfire' : 'soul_campfire';
        g.set(j * 2, 0, i * 2, name, { facing, lit: 'true', signal_fire: 'false', waterlogged: 'false' });
        g.blockEntity(j * 2, 0, i * 2, 'campfire', { Items: itemList(food.slice(0, n)), CookingTimes: nbt.intArray([0, 0, 0, 0]), CookingTotalTimes: nbt.intArray([600, 600, 600, 600]) });
      });
    });
    // Unlit, with a block item and a sword.
    g.set(8, 0, 0, 'campfire', { facing: 'south', lit: 'false', signal_fire: 'false', waterlogged: 'false' });
    g.blockEntity(8, 0, 0, 'campfire', { Items: itemList(['stone', 'diamond_sword', 'mutton', 'rabbit']) });
    return g;
  },

  /** Lecterns with a book in each facing and one without; the enchanting table; vaults with their key items. */
  lecterns() {
    const g = new Gallery();
    HORIZONTAL.forEach((facing, i) => g.set(i * 2, 0, 0, 'lectern', { facing, has_book: 'true', powered: 'false' }));
    g.set(8, 0, 0, 'lectern', { facing: 'south', has_book: 'false', powered: 'false' });
    g.set(0, 0, 3, 'enchanting_table');
    g.set(3, 0, 3, 'enchanting_table');
    g.set(2, 0, 4, 'bookshelf');
    const vault = (x: number, ominous: boolean, key: string) => {
      g.set(x, 0, 6, 'vault', { facing: 'south', ominous: String(ominous), vault_state: 'active' });
      g.blockEntity(x, 0, 6, 'vault', { shared_data: nbt.compound({ display_item: nbt.compound({ id: nbt.string(`minecraft:${key}`), count: nbt.int(1) }) }) });
    };
    vault(0, false, 'diamond');
    vault(2, true, 'heavy_core');
    vault(4, false, 'golden_apple');
    return g;
  },

  /** A wall of oak shelves holding the catalogue, three items each, facing the front View. */
  catalogue() {
    const g = new Gallery();
    const perRow = 8;
    for (let s = 0; s * 3 < CATALOGUE.length; s++) {
      const x = s % perRow;
      const y = Math.floor(s / perRow);
      g.set(x, y, 0, 'oak_shelf', shelfState('south'));
      g.blockEntity(x, y, 0, 'shelf', { Items: itemList(CATALOGUE.slice(s * 3, s * 3 + 3)), align_items_to_bottom: nbt.byte(1) });
    }
    return g;
  },
};
Object.assign(galleries, itemGalleries);

// ---------------------------------------------------------------------------
// Entities (src/core/entities): positions computed as the game does, saved as Litematica does.
// ---------------------------------------------------------------------------

const hanging = await import('../src/core/entities/hanging');
type EFacing = 'down' | 'up' | 'north' | 'south' | 'west' | 'east';
const FACING_3D: Record<EFacing, number> = { down: 0, up: 1, north: 2, south: 3, west: 4, east: 5 };
const FACING_2D: Partial<Record<EFacing, number>> = { south: 0, west: 1, north: 2, east: 3 };
const stack = (id: string, components?: Record<string, Tagged>, count = 1): Tagged =>
  nbt.compound({ id: nbt.string(id.includes(':') ? id : `minecraft:${id}`), count: nbt.int(count), ...(components && { components: nbt.compound(components) }) });
const rot = (yaw: number, pitch = 0): Tagged => nbt.list(5, [nbt.float(yaw), nbt.float(pitch)]);
const floats = (...v: number[]): Tagged => nbt.list(5, v.map((x) => nbt.float(x)));
const blockStateTag = (name: string, props: Props = {}): Tagged =>
  nbt.compound({ Name: nbt.string(B(name)), ...(Object.keys(props).length > 0 && { Properties: nbt.compound(Object.entries(props).map(([k, v]) => [k, nbt.string(v)])) }) });

/** An item frame hanging in block (x, y, z), facing out of the wall it is on. */
function frame(g: Gallery, x: number, y: number, z: number, facing: EFacing, item?: Tagged, extra: Record<string, Tagged> = {}, glow = false): void {
  const c = hanging.itemFrameCenter([x, y, z], facing);
  g.entity(c[0], c[1], c[2], glow ? 'glow_item_frame' : 'item_frame', {
    Facing: nbt.byte(FACING_3D[facing]),
    block_pos: nbt.intArray([x, y, z]),
    ...(item && { Item: item }),
    ...extra,
  });
}

function painting(g: Gallery, x: number, y: number, z: number, facing: EFacing, variant: string, w: number, h: number): void {
  const c = hanging.paintingCenter([x, y, z], facing, w, h);
  g.entity(c[0], c[1], c[2], 'painting', { facing: nbt.byte(FACING_2D[facing]!), block_pos: nbt.intArray([x, y, z]), variant: nbt.string(`minecraft:${variant}`) });
}

const PAINTINGS: Record<string, [number, number]> = {
  alban: [1, 1], aztec: [1, 1], aztec2: [1, 1], backyard: [3, 4], baroque: [2, 2], bomb: [1, 1], bouquet: [3, 3], burning_skull: [4, 4], bust: [2, 2], cavebird: [3, 3],
  changing: [4, 2], cotan: [3, 3], courbet: [2, 1], creebet: [2, 1], dennis: [3, 3], donkey_kong: [4, 3], earth: [2, 2], endboss: [3, 3], fern: [3, 3], fighters: [4, 2],
  finding: [4, 2], fire: [2, 2], graham: [1, 2], humble: [2, 2], kebab: [1, 1], lowmist: [4, 2], match: [2, 2], meditative: [1, 1], orb: [4, 4], owlemons: [3, 3],
  passage: [4, 2], pigscene: [4, 4], plant: [1, 1], pointer: [4, 4], pond: [3, 4], pool: [2, 1], prairie_ride: [1, 2], sea: [2, 1], skeleton: [4, 3], skull_and_roses: [2, 2],
  stage: [2, 2], sunflowers: [3, 3], sunset: [2, 1], tides: [3, 3], unpacked: [4, 4], void: [2, 2], wanderer: [1, 2], wasteland: [1, 1], water: [2, 2], wind: [2, 2], wither: [2, 2],
};

const standPose = (p: Partial<Record<'Head' | 'Body' | 'LeftArm' | 'RightArm' | 'LeftLeg' | 'RightLeg', [number, number, number]>>): Tagged =>
  nbt.compound(Object.entries(p).map(([k, v]) => [k, floats(...v)]));
const equipment = (e: Partial<Record<'head' | 'chest' | 'legs' | 'feet' | 'mainhand' | 'offhand', Tagged>>): Tagged => nbt.compound(e as Record<string, Tagged>);
const armorSet = (material: string, dyed?: number): Tagged => {
  const c = dyed === undefined ? undefined : { 'minecraft:dyed_color': nbt.int(dyed) };
  return equipment({ head: stack(`${material}_helmet`, c), chest: stack(`${material}_chestplate`, c), legs: stack(`${material}_leggings`, c), feet: stack(`${material}_boots`, c) });
};
const flag = (v: boolean) => nbt.byte(v ? 1 : 0);

const MINECARTS = ['minecart', 'chest_minecart', 'furnace_minecart', 'hopper_minecart', 'tnt_minecart', 'spawner_minecart', 'command_block_minecart'];
const RAIL = (shape: string) => ['rail', { shape, waterlogged: 'false' }] as const;

const entityGalleries: Record<string, () => Gallery> = {
  /** Every cart type on straight rails (both axes); custom contents; sloped and curved rails; off the rails with a saved rotation. */
  minecarts() {
    const g = new Gallery();
    MINECARTS.forEach((type, i) => {
      const x = i * 2;
      for (let z = 0; z < 3; z++) g.set(x, 0, z, 'stone');
      g.set(x, 1, 0, ...RAIL('north_south'));
      g.entity(x + 0.5, 1, 0.5, type);
      g.set(x, 1, 2, 'powered_rail', { shape: 'east_west', powered: 'true', waterlogged: 'false' });
      g.entity(x + 0.5, 1, 2.5, type, { Rotation: rot(37) });
    });
    // Custom contents: DisplayState and DisplayOffset.
    for (let x = 0; x < 6; x++) g.set(x, 0, 4, 'stone');
    g.set(0, 1, 4, ...RAIL('east_west'));
    g.entity(0.5, 1, 4.5, 'minecart', { DisplayState: blockStateTag('diamond_block'), DisplayOffset: nbt.int(6) });
    g.set(2, 1, 4, ...RAIL('east_west'));
    g.entity(2.5, 1, 4.5, 'chest_minecart', { DisplayState: blockStateTag('furnace', { facing: 'east', lit: 'true' }), DisplayOffset: nbt.int(10) });
    g.set(4, 1, 4, ...RAIL('east_west'));
    g.entity(4.5, 1, 4.5, 'furnace_minecart', { Fuel: nbt.short(100) });
    // Sloped rails: each ascending direction.
    ['ascending_east', 'ascending_west', 'ascending_north', 'ascending_south'].forEach((shape, i) => {
      const x = i * 3;
      g.set(x, 0, 7, 'stone');
      g.set(x, 1, 7, ...RAIL(shape));
      g.set(x - 1, 0, 7, 'stone');
      g.set(x + 1, 1, 7, 'stone');
      g.entity(x + 0.5, 1.5, 7.5, 'minecart');
    });
    // Curves: each curved shape, cart in the middle of the curve.
    ['south_east', 'south_west', 'north_west', 'north_east'].forEach((shape, i) => {
      const x = i * 2;
      g.set(x, 0, 10, 'stone');
      g.set(x, 1, 10, ...RAIL(shape));
      g.entity(x + 0.5, 1, 10.5, 'hopper_minecart');
    });
    // Off rails: rotations 0, 45, 90 and a pitch.
    [0, 45, 90, 135].forEach((yaw, i) => {
      g.set(i * 2, 0, 12, 'grass_block', { snowy: 'false' });
      g.entity(i * 2 + 0.5, 1, 12.5, 'chest_minecart', { Rotation: rot(yaw, i === 3 ? 20 : 0) });
    });
    return g;
  },

  /** Item frames on all six faces, rotations 0–7, glow, invisible, map, empty. */
  frames() {
    const g = new Gallery();
    // A wall along x at z 0 facing south: frames in front (z 1), items rotated 0–7.
    for (let x = 0; x < 8; x++) for (let y = 0; y < 3; y++) g.set(x, y, 0, 'oak_planks');
    const items = ['diamond_sword', 'stone', 'clock', 'oak_stairs', 'apple', 'torch', 'shield', 'player_head'];
    for (let r = 0; r < 8; r++) frame(g, r, 2, 1, 'south', stack('diamond_sword'), { ItemRotation: nbt.byte(r) });
    items.forEach((id, i) => frame(g, i, 1, 1, 'south', stack(id), i === 7 ? {} : {}, i % 2 === 1));
    frame(g, 0, 0, 1, 'south', stack('filled_map', { 'minecraft:map_id': nbt.int(3) }));
    frame(g, 1, 0, 1, 'south', stack('filled_map', { 'minecraft:map_id': nbt.int(3) }), { ItemRotation: nbt.byte(1) }, true);
    frame(g, 2, 0, 1, 'south', stack('golden_apple'), { Invisible: flag(true) });
    frame(g, 3, 0, 1, 'south');
    frame(g, 4, 0, 1, 'south', undefined, {}, true);
    frame(g, 5, 0, 1, 'south', stack('filled_map', { 'minecraft:map_id': nbt.int(3) }), { Invisible: flag(true) });
    // A pillar with a frame on each side, a floor frame and a ceiling frame.
    for (let y = 0; y < 3; y++) g.set(11, y, 3, 'stone_bricks');
    frame(g, 11, 1, 2, 'north', stack('compass'));
    frame(g, 11, 1, 4, 'south', stack('compass'));
    frame(g, 10, 1, 3, 'west', stack('compass'));
    frame(g, 12, 1, 3, 'east', stack('compass'));
    frame(g, 11, 3, 3, 'up', stack('bow'), { ItemRotation: nbt.byte(1) });
    g.set(14, 3, 3, 'stone_bricks');
    frame(g, 14, 2, 3, 'down', stack('bow'), { ItemRotation: nbt.byte(1) });
    g.set(14, -1, 3, 'stone_bricks');
    frame(g, 14, 0, 3, 'up', stack('oak_log'), { ItemRotation: nbt.byte(2) });
    return g;
  },

  /** Every painting variant on a south-facing wall, and one painting per wall direction. */
  paintings() {
    const g = new Gallery();
    let x = 0;
    let y = 0;
    const rowHeight = 5;
    const width = 40;
    for (const [variant, [w, h]] of Object.entries(PAINTINGS)) {
      if (x + w > width) {
        x = 0;
        y += rowHeight;
      }
      for (let i = 0; i < w; i++) for (let j = 0; j < h; j++) g.set(x + i, y + j, 0, 'white_concrete');
      // The painting's block is the one `paintingBlock` gives for its centre: for even sizes, left/below centre.
      const bx = x + Math.floor((w - 1) / 2);
      const by = y + Math.floor((h - 1) / 2);
      // Facing south the counter-clockwise side is east (+x); for even widths the block is left of centre.
      painting(g, w % 2 === 0 ? bx : bx, by, 1, 'south', variant, w, h);
      x += w + 1;
    }
    // A pillar with a 2×2 painting on each side.
    const px = 50;
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) g.set(px + i, j, 10 + i - i, 'stone');
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) for (let k = 0; k < 4; k++) g.set(px + i, j, 10 + k, 'stone');
    painting(g, px + 1, 1, 9, 'north', 'bust', 2, 2);
    painting(g, px + 1, 1, 14, 'south', 'bust', 2, 2);
    painting(g, px - 1, 1, 11, 'west', 'skeleton', 4, 3);
    painting(g, px + 4, 1, 12, 'east', 'wanderer', 1, 2);
    return g;
  },

  /** Armour stands: default, poses, small, arms, no base plate, invisible, armour sets, hand and head items. */
  stands() {
    const g = new Gallery();
    for (let x = 0; x < 20; x++) for (let z = 0; z < 9; z++) g.set(x, 0, z, 'smooth_stone');
    const stand = (x: number, z: number, data: Record<string, Tagged>, yaw = 0) => g.entity(x + 0.5, 1, z + 0.5, 'armor_stand', { Rotation: rot(yaw), ...data });
    stand(0, 0, {});
    stand(2, 0, { ShowArms: flag(true) });
    stand(4, 0, { Small: flag(true), ShowArms: flag(true) });
    stand(6, 0, { NoBasePlate: flag(true), ShowArms: flag(true) });
    stand(8, 0, { ShowArms: flag(true) }, 45);
    stand(10, 0, { ShowArms: flag(true), Pose: standPose({ Head: [-20, 30, 0], Body: [0, 20, 0], LeftArm: [-90, 0, -10], RightArm: [-110, 20, 10], LeftLeg: [-30, 0, 0], RightLeg: [30, 0, 0] }) });
    stand(12, 0, { ShowArms: flag(true), Pose: standPose({ RightArm: [0, 0, 90], LeftArm: [0, 0, -90], Body: [10, 0, 0] }) }, 180);
    stand(14, 0, { Invisible: flag(true), equipment: armorSet('iron') });
    stand(16, 0, { Marker: flag(true), ShowArms: flag(true) });
    // Armour sets.
    ['leather', 'chainmail', 'iron', 'golden', 'diamond', 'netherite', 'copper'].forEach((m, i) => stand(i * 2, 3, { ShowArms: flag(true), equipment: armorSet(m) }));
    stand(14, 3, { ShowArms: flag(true), equipment: armorSet('leather', 0x3c44aa) });
    stand(16, 3, { ShowArms: flag(true), Small: flag(true), equipment: armorSet('diamond') });
    stand(18, 3, { ShowArms: flag(true), equipment: equipment({ head: stack('turtle_helmet'), chest: stack('elytra') }) });
    // Hands and heads.
    stand(0, 6, { ShowArms: flag(true), equipment: equipment({ mainhand: stack('diamond_sword'), offhand: stack('shield') }) });
    stand(2, 6, { ShowArms: flag(true), equipment: equipment({ mainhand: stack('bow'), offhand: stack('torch') }) });
    stand(4, 6, { equipment: equipment({ mainhand: stack('trident'), head: stack('skeleton_skull') }) });
    stand(6, 6, { ShowArms: flag(true), equipment: equipment({ head: stack('carved_pumpkin'), mainhand: stack('stone') }) });
    stand(8, 6, { ShowArms: flag(true), equipment: equipment({ head: stack('player_head', { 'minecraft:profile': nbt.string('jeb_') }) }) });
    stand(10, 6, { ShowArms: flag(true), equipment: equipment({ head: stack('dragon_head') }) });
    stand(12, 6, { ShowArms: flag(true), equipment: equipment({ head: stack('creeper_head') }), Small: flag(true) });
    stand(14, 6, { ShowArms: flag(true), equipment: equipment({ head: stack('oak_leaves'), mainhand: stack('fishing_rod') }) });
    stand(16, 6, { ShowArms: flag(true), equipment: equipment({ head: stack('piglin_head'), mainhand: stack('crossbow') }) });
    stand(18, 6, { ShowArms: flag(true), Pose: standPose({ RightArm: [-90, 0, 0], LeftArm: [-90, 0, 0] }), equipment: equipment({ mainhand: stack('iron_axe'), offhand: stack('apple') }) });
    return g;
  },

  /** Leash knots, end crystals, boats, rafts, dropped items, falling blocks, primed TNT, cushions, display entities. */
  props() {
    const g = new Gallery();
    for (let x = 0; x < 24; x++) for (let z = 0; z < 14; z++) g.set(x, 0, z, 'smooth_stone');
    // Leash knots on fences and a wall.
    g.set(0, 1, 0, 'oak_fence', { north: 'false', south: 'false', east: 'false', west: 'false', waterlogged: 'false' });
    g.set(2, 1, 0, 'nether_brick_fence', { north: 'false', south: 'false', east: 'false', west: 'false', waterlogged: 'false' });
    for (const x of [0, 2]) {
      const c = hanging.leashKnotCenter([x, 1, 0]);
      g.entity(c[0], c[1], c[2], 'leash_knot', { block_pos: nbt.intArray([x, 1, 0]) });
    }
    // End crystals, with and without base.
    g.set(5, 1, 0, 'obsidian');
    g.entity(5.5, 2, 0.5, 'end_crystal', { ShowBottom: flag(false) });
    g.set(8, 1, 0, 'bedrock');
    g.entity(8.5, 2, 0.5, 'end_crystal', { ShowBottom: flag(true) });
    // Boats of every wood, chest boats, rafts.
    ['oak', 'spruce', 'birch', 'jungle', 'acacia', 'cherry', 'dark_oak', 'pale_oak', 'mangrove', 'poplar'].forEach((w, i) => {
      g.entity(i * 2 + 1, 1, 3.5, `${w}_boat`, { Rotation: rot(90) });
      g.entity(i * 2 + 1, 1, 6.5, `${w}_chest_boat`, { Rotation: rot(90) });
    });
    g.entity(21, 1, 3.5, 'bamboo_raft', { Rotation: rot(90) });
    g.entity(21, 1, 6.5, 'bamboo_chest_raft', { Rotation: rot(30) });
    // Dropped items, falling blocks, primed TNT, cushions.
    ['diamond', 'stone', 'diamond_sword', 'oak_fence', 'red_bed'].forEach((id, i) => g.entity(i + 0.5, 1, 9.5, 'item', { Item: stack(id, undefined, i === 1 ? 40 : 1), Age: nbt.short(i * 7) }));
    g.entity(6.5, 1, 9.5, 'falling_block', { BlockState: blockStateTag('sand') });
    g.entity(7.5, 1.5, 9.5, 'falling_block', { BlockState: blockStateTag('anvil', { facing: 'north' }) });
    g.entity(9, 1, 9.5, 'tnt', { fuse: nbt.short(80) });
    g.entity(10.5, 1, 9.5, 'tnt', { fuse: nbt.short(2) });
    ['white', 'red', 'blue'].forEach((c, i) => g.entity(12.5 + i, 1, 9.5, 'cushion', { color: nbt.string(c), Rotation: rot(i * 90) }));
    // Display entities.
    g.entity(0.5, 1, 12.5, 'block_display', { block_state: blockStateTag('glass') });
    g.entity(2, 1, 12, 'block_display', {
      block_state: blockStateTag('oak_stairs', { facing: 'east', half: 'bottom', shape: 'straight', waterlogged: 'false' }),
      transformation: nbt.compound({ translation: floats(0, 0, 0), left_rotation: floats(0, 0.3826834, 0, 0.9238795), scale: floats(1, 0.5, 1), right_rotation: floats(0, 0, 0, 1) }),
    });
    g.entity(4, 1, 12, 'block_display', {
      block_state: blockStateTag('diamond_block'),
      transformation: nbt.list(5, [0.5, 0, 0, 0, 0, 0.5, 0, 0.25, 0, 0, 0.5, 0, 0, 0, 0, 1].map((v) => nbt.float(v))),
      brightness: nbt.compound({ sky: nbt.int(15), block: nbt.int(15) }),
    });
    g.entity(6.5, 1.5, 12.5, 'item_display', { item: stack('diamond_sword'), item_display: nbt.string('fixed'), Rotation: rot(30) });
    g.entity(8.5, 1.5, 12.5, 'item_display', { item: stack('chest'), transformation: nbt.compound({ translation: floats(0, 0, 0), left_rotation: nbt.compound({ angle: nbt.float(0.6), axis: floats(1, 0, 0) }), scale: floats(1, 1, 1), right_rotation: floats(0, 0, 0, 1) }) });
    g.entity(11.5, 1, 12.5, 'text_display', { text: nbt.string('{"text":"Hello, text display","color":"gold"}'), Rotation: rot(0) });
    g.entity(16.5, 1, 12.5, 'text_display', {
      text: nbt.compound({ text: nbt.string('Line one, quite a long one that wraps'), bold: nbt.byte(1) }),
      line_width: nbt.int(80),
      background: nbt.int(0x80204080 | 0),
      alignment: nbt.string('left'),
      shadow: flag(true),
    });
    g.entity(20.5, 1, 12.5, 'text_display', { text: nbt.string('Facing west'), Rotation: rot(90), default_background: flag(true) });
    return g;
  },

  /** Mobs and other entities without a renderer: labelled placeholder boxes. */
  mobs() {
    const g = new Gallery();
    const ids = ['zombie', 'skeleton', 'creeper', 'cow', 'pig', 'chicken', 'villager', 'iron_golem', 'horse', 'bat', 'slime', 'ghast', 'enderman', 'wolf', 'cat', 'squid', 'allay', 'warden', 'experience_orb', 'arrow', 'marker', 'interaction'];
    ids.forEach((id, i) => {
      const x = (i % 8) * 5;
      const z = Math.floor(i / 8) * 6;
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) g.set(x + dx, 0, z + dz, 'grass_block', { snowy: 'false' });
      g.entity(x + 0.5, 1, z + 0.5, id, { Rotation: rot(i * 20) });
    });
    return g;
  },

  /** A few hundred entities of every kind, for timings. */
  crowd() {
    const g = new Gallery();
    const n = 20;
    for (let x = 0; x < n * 2; x++) for (let z = 0; z < n * 2; z++) g.set(x, 0, z, 'smooth_stone');
    let k = 0;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const x = i * 2 + 0.5;
        const z = j * 2 + 0.5;
        switch (k++ % 8) {
          case 0:
            g.set(i * 2, 1, j * 2, ...RAIL('north_south'));
            g.entity(x, 1, z, MINECARTS[k % MINECARTS.length]!);
            break;
          case 1:
            g.entity(x, 1, z, 'armor_stand', { ShowArms: flag(true), equipment: armorSet('iron'), Rotation: rot(k * 13) });
            break;
          case 2:
            g.set(i * 2, 1, j * 2, 'oak_planks');
            frame(g, i * 2, 1, j * 2 + 1, 'south', stack('diamond_sword'), { ItemRotation: nbt.byte(k % 8) });
            break;
          case 3:
            g.entity(x, 1, z, 'item', { Item: stack('apple') });
            break;
          case 4:
            g.entity(x, 1, z, 'zombie');
            break;
          case 5:
            g.entity(x, 1, z, 'oak_boat', { Rotation: rot(k * 17) });
            break;
          case 6:
            g.set(i * 2, 1, j * 2, 'stone');
            painting(g, i * 2, 1, j * 2 + 1, 'south', 'kebab', 1, 1);
            break;
          default:
            g.entity(x, 1, z, 'text_display', { text: nbt.string(`#${k}`) });
        }
      }
    }
    return g;
  },
};
Object.assign(galleries, entityGalleries);

const [outDir, ...names] = process.argv.slice(2);
if (outDir === undefined) {
  process.stderr.write(`usage: node scripts/gallery.ts <out-dir> [${Object.keys(galleries).join('|')}…]\n`);
  process.exit(2);
}
mkdirSync(resolve(outDir), { recursive: true });
for (const name of names.length > 0 ? names : Object.keys(galleries)) {
  const make = galleries[name];
  if (make === undefined) {
    process.stderr.write(`unknown gallery ${name}\n`);
    process.exit(2);
  }
  const path = join(resolve(outDir), `${name}.litematic`);
  writeFileSync(path, make().build());
  process.stdout.write(`${path}\n`);
}
