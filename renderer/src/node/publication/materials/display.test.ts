import { expect, it } from 'vitest';
import { stackLimit } from './display.ts';
import { stackSummary } from '../../../core/stacks.ts';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encode, decode } from 'fast-png';
import { zipSync } from 'fflate';
import { hash } from '../files.ts';
import { parseLitematic } from '../../../core/schematic/litematic.ts';
import { litematic } from '../../../core/schematic/test-litematic.ts';
import { buildVolume } from '../../../core/schematic/volume.ts';
import { prepareMaterials, validateMaterialOptions } from './index.ts';

it('reads exact limits only for a verified Target version, including non-stackable slots', () => {
  const digest = '4508d006323f24fa02876310c192d739af56516eb259000ac50f0909a68c9a2d';
  expect(stackLimit(digest, 'oak_sign')).toBe(16);
  expect(stackLimit('unknown', 'oak_sign')).toBeUndefined();
  expect(stackSummary(646, stackLimit(digest, 'oak_planks')!)).toEqual({ units:646, stacks:10, remainder:6, slots:11 });
  expect(stackSummary(4, stackLimit(digest, 'hopper_minecart')!)).toEqual({ units:4, stacks:4, remainder:0, slots:4 });
});

it('renders a portable icon from the selected model and checks replacement inputs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'kit-materials-'));
  try {
    const jar = join(dir, 'client.jar');
    const art = encode({ width:1, height:1, data:Uint8Array.of(90,200,240,255) });
    const archive = zipSync({
      'version.json': Buffer.from('{"id":"26.3","world_version":5023}'),
      'data/minecraft/recipe/tile.json': Buffer.from('{"type":"minecraft:smelting","ingredient":"minecraft:clay","result":{"id":"minecraft:tile"}}'),
      'data/minecraft/recipe/clay.json': Buffer.from('{"type":"minecraft:crafting_shapeless","ingredients":["minecraft:mud"],"result":{"id":"minecraft:clay"}}'),
      'assets/minecraft/items/clay.json': Buffer.from('{}'),
      'assets/minecraft/items/mud.json': Buffer.from('{}'),
      'assets/minecraft/lang/en_us.json': Buffer.from('{"item.minecraft.tile":"Glazed Tile"}'),
      'assets/minecraft/items/tile.json': Buffer.from('{"model":{"type":"minecraft:model","model":"minecraft:item/tile"}}'),
      'assets/minecraft/models/item/tile.json': Buffer.from('{"parent":"minecraft:builtin/generated","textures":{"layer0":"minecraft:item/tile"}}'),
      'assets/minecraft/textures/item/tile.png': art,
    });
    await writeFile(jar, archive);
    const volume = buildVolume(parseLitematic(litematic([{
      name:'test', position:[0,0,0], size:[1,1,1], table:[{ name:'minecraft:tile' }], cells:[0],
    }])));
    const source = { dir, jar, volume, java:'26.3', dataVersion:5023, sha256:'abc', draft:{ clientHash:hash(archive) } };
    const bases = ['tile'];
    expect((await prepareMaterials(source, { bases })).errors.join()).toMatch(/stack/);
    const tile = { stack:16, reason:'Synthetic limit' };
    const ready = await prepareMaterials(source, { bases, display:{ tile } });
    expect(ready.errors).toEqual([]);
    expect(ready.items.tile?.display).toMatchObject({ name:'Glazed Tile', stack:16 });
    const icon = ready.items.tile!.display!.icon;
    const bytes = await readFile(ready.files[icon.file]!);
    expect(hash(bytes)).toEqual(icon.sha256);
    expect(decode(bytes).data.some(n => n > 0)).toBe(true);
    const display = { tile:{ ...tile, icon:'replacement.png' } };
    expect((await prepareMaterials(source, { bases, display })).errors.join()).toMatch(/replacement/);
    await writeFile(join(dir, 'release/icons/replacement.png'), art);
    const updated = await prepareMaterials(source, { bases, display });
    expect(updated.items.tile?.display?.icon.sha256).toEqual(hash(art));
    const substitute = { ...display.tile, name:'Clay' };
    const expanded = await prepareMaterials(source, { bases:['mud'], display:{ tile, mud:{ ...substitute, name:'Mud' } } });
    expect(expanded.errors).toEqual([]);
    expect(expanded.items.clay?.display).toBeUndefined();
    const shortened = await prepareMaterials(source, { bases:['clay'], display:{ tile, clay:substitute } });
    expect(shortened.items.clay?.display?.name).toBe('Clay');
    expect(shortened.files).not.toHaveProperty('item-mud.png');
    const stale = await prepareMaterials(source, { bases, display, setup:[{ kind:'correct', id:'tile', quantity:2, reason:'Supply spare' }] });
    expect(stale.errors.join()).toMatch(/sha256/);
    await expect(prepareMaterials({ ...source, java:'26.4' }, { bases, display })).rejects.toThrow(/client/);
  } finally {
    await rm(dir, { recursive:true, force:true });
  }
});

it('rejects malformed decisions before saving an edit, including a mistyped field or path', () => {
  expect(() => validateMaterialOptions({ setup:[null] })).toThrow(/setup/);
  expect(() => validateMaterialOptions({ base:['stone'] })).toThrow(/base/);
  expect(() => validateMaterialOptions({ display:{ stone:{ reason:'source', icon:'../stone.png' } } })).toThrow(/icon/);
  expect(() => validateMaterialOptions({ bases:['stone'], display:{ stone:{ reason:'source', stack:64 } } })).not.toThrow();
});
