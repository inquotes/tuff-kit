import { expect, it } from 'vitest';
import { parseLitematic } from '../../../core/schematic/litematic.ts';
import { litematic } from '../../../core/schematic/test-litematic.ts';
import { buildVolume } from '../../../core/schematic/volume.ts';
import { survival } from './survival.ts';

function row(...states: [string, Record<string,string>?][]) {
  return buildVolume(parseLitematic(litematic([{
    name: 'Row', position: [0,0,0], size: [states.length,1,1],
    table: states.map(([name, properties]) => ({ name: 'minecraft:' + name, properties })),
    cells: states.map((_, i) => i),
  }])));
}

it('counts placements separately from occupied positions in the resolved volume', () => {
  const volume = row(['oak_door', { half:'lower' }], ['red_bed',{ part:'head', facing:'west' }],
    ['red_bed',{ part:'foot', facing:'west' }], ['piston',{facing:'east'}], ['piston_head',{facing:'east'}],
    ['redstone_wire'], ['redstone_wall_torch'], ['oak_slab',{ type:'double' }],
    ['oak_slab',{ type:'top', waterlogged:'true' }], ['water'], ['oak_door',{half:'upper'}],
    ...Array.from({length:9}, (): [string] => ['air']));
  expect(survival({...volume,size:[10,2,1]}, () => true)).toMatchObject({
    occupied: 11, water: 1, waterlogged: 1, errors: [],
    quantities: { oak_door: 1, red_bed: 1, piston: 1, redstone: 1, redstone_torch: 1, oak_slab: 3 },
  });
});

it('counts obsidian but needs no inventory item for either Nether portal orientation', () => {
  const volume = row(['obsidian'],['nether_portal',{axis:'x'}],['nether_portal',{axis:'z'}],['obsidian']);
  const result = survival(volume, id => id === 'obsidian');
  expect(result.errors).toEqual([]);
  expect(result.occupied).toBe(4);
  expect(result.quantities).toEqual({obsidian:2});
  expect(result.states.filter(s => s.key.startsWith('minecraft:nether_portal')).map(s => s.cost)).toEqual([{},{}]);
});

it('counts farmland and paths as dirt and crops as planting stock', () => {
  const volume = row(['farmland'],['dirt_path'],['wheat'],['beetroots'],['carrots'],['potatoes']);
  expect(survival(volume, () => true).quantities).toEqual({
    dirt:2,wheat_seeds:1,beetroot_seeds:1,carrot:1,potato:1,
  });
});

it('records supplies and mobs separately, reconciles setup entities and blocks duplicate adds', () => {
  const volume = {
    ...row(['chest']),
    blockEntities: new Map([[0,{ pos:[0,0,0] as const, nbt:{ Items:[{id:'minecraft:coal',count:8}] } }]]),
    entities: ['hopper_minecart','item','villager'].map(id => ({ id:'minecraft:' + id, pos:[0,0,0] as const, nbt:{} })),
  };
  const cart = { id:'hopper_minecart', kind:'add' as const, quantity:1, reason:'Bring a cart' };
  const result = survival(volume, () => true, { setup:[cart] });
  expect(result.quantities).toEqual({ chest:1, hopper_minecart:1 });
  expect(result).toMatchObject({ supplies:{ coal:8 }, dropped:1, entities:{ villager:1 } });
  expect(result.errors.join()).toMatch(/correct/);
  const edits = [{ ...cart, kind:'correct' as const, quantity:4 }, { ...cart, id:'rail', quantity:8 }];
  expect(survival(volume, () => true, { setup:edits }).quantities).toEqual({ chest:1, hopper_minecart:4, rail:8 });
  expect(survival(volume, () => true, { setup:[...edits,cart] }).errors.join()).toMatch(/duplicate/);
});

it('requires a reasoned placement decision for an unsupported state', () => {
  const volume = row(['lava'],['candle',{ candles:'3' }],['snow',{ layers:'6' }]);
  expect(survival(volume, () => true).errors.join()).toContain('lava');
  const result = survival(volume, () => true, {
    placements: { 'minecraft:lava': { items:{ lava_bucket:1 }, reason:'One source, return bucket' } },
  });
  expect(result.errors).toEqual([]);
  expect(result.quantities).toEqual({ lava_bucket:1, candle:3, snow:6 });
});

it('blocks orphaned generated parts in the merged volume until explicitly reconciled', () => {
  const volume = row(['stone'],['oak_door',{half:'upper'}],['red_bed',{part:'head',facing:'east'}],['piston_head',{facing:'up'}]);
  const result = survival(volume, () => true);
  expect(result.errors.join()).toMatch(/oak_door/);
  expect(result.errors.join()).toMatch(/red_bed/);
  expect(result.errors.join()).toMatch(/piston_head/);
});
