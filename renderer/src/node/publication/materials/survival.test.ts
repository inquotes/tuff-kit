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
  const volume = row(['oak_door', { half:'lower' }], ['oak_door', { half:'upper' }],
    ['red_bed',{ part:'head' }], ['red_bed',{ part:'foot' }], ['piston'], ['piston_head'],
    ['redstone_wire'], ['redstone_wall_torch'], ['oak_slab',{ type:'double' }],
    ['oak_slab',{ type:'top', waterlogged:'true' }], ['water']);
  expect(survival(volume, () => true)).toMatchObject({
    occupied: 11, water: 1, waterlogged: 1, errors: [],
    quantities: { oak_door: 1, red_bed: 1, piston: 1, redstone: 1, redstone_torch: 1, oak_slab: 3 },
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
