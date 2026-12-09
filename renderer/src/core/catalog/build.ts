import { readJson } from '../assets/files.ts';
import { decodeTexture, type RgbaImage } from '../atlas/png.ts';
import { BlockModelResolver } from '../blockstates/BlockModelResolver.ts';
import { createTintResolver } from '../tint/resolver.ts';
import type { AssetSource, BlockState, ModelElement } from '../types.ts';
import { drawnAppearance, placeElements, SIDES, textureAppearance, TOP_AND_SIDES, type Appearance, type TextureRegion } from './appearance.ts';
import { FAMILY_OVERRIDES } from './familyOverrides.ts';
import { familyOf, shapedBase, titleCase, type NamingContext } from './families.ts';
import {
  CATALOG_FORMAT,
  SHAPED,
  SHAPES,
  type Catalog,
  type CatalogBlock,
  type CatalogFamily,
  type Shape,
} from './types.ts';

export interface BuildOptions {
  /** Block name → Family ID; defaults to `FAMILY_OVERRIDES`. */
  readonly overrides?: Readonly<Record<string, string>>;
}

const BLOCKSTATES = 'assets/minecraft/blockstates/';

/** A block record while the catalog is being built. */
type Draft = Omit<CatalogBlock, 'base' | 'variants'> & { base?: string; variants?: Partial<Record<Shape, string>> };

/** Block tags that give a shape, most specific first. */
const SHAPE_TAGS: readonly (readonly [tag: string, shape: Shape])[] = [
  ['stairs', 'stairs'],
  ['slabs', 'slab'],
  ['walls', 'wall'],
  ['fence_gates', 'fence_gate'],
  ['fences', 'fence'],
  ['doors', 'door'],
  ['trapdoors', 'trapdoor'],
  ['buttons', 'button'],
  ['pressure_plates', 'pressure_plate'],
  ['standing_signs', 'sign'],
  ['wall_signs', 'wall_sign'],
  ['ceiling_hanging_signs', 'hanging_sign'],
  ['wall_hanging_signs', 'wall_hanging_sign'],
  ['wool_carpets', 'carpet'],
  ['bars', 'bars'],
  ['chains', 'chain'],
  ['wooden_shelves', 'shelf'],
  ['leaves', 'leaves'],
];

/**
 * Builds the catalog of every block in `assets` (a Target version's client jar): one record per
 * blockstate file under `assets/minecraft/blockstates/`, with its Family, shape, properties and
 * look, and one record per Family. Reads blockstates, models, textures, the `en_us` names, the
 * plains biome and block tags under `data/minecraft/tags/block/`; nothing else.
 */
export function buildCatalog(assets: AssetSource, version: string, options: BuildOptions = {}): Catalog {
  const names = assets
    .list(BLOCKSTATES)
    .filter((p) => p.endsWith('.json'))
    .map((p) => p.slice(BLOCKSTATES.length, -'.json'.length))
    .sort();
  const tags = new TagReader(assets);
  const context: NamingContext = {
    blocks: new Set(names),
    woods: [...tags.get('planks')].map((id) => id.replace(/^minecraft:/, '').replace(/_planks$/, '')),
    overrides: options.overrides ?? FAMILY_OVERRIDES,
  };
  const lang = (readJson(assets, 'assets/minecraft/lang/en_us.json') ?? {}) as Record<string, string>;
  const shapeTags = SHAPE_TAGS.map(([tag, shape]) => [tags.get(tag), shape] as const);

  const resolver = new BlockModelResolver(assets);
  const tintFor = createTintResolver(assets);
  const textures = new Map<string, RgbaImage | undefined>();
  const texture = (id: string) => {
    if (!textures.has(id)) textures.set(id, decodeTexture(assets, id));
    return textures.get(id);
  };

  const families = new Map<string, string>(names.map((n) => [n, familyOf(n, context)]));
  const blocks = new Map<string, Draft>();

  for (const name of names) {
    const id = `minecraft:${name}`;
    const properties = blockProperties(readJson(assets, `${BLOCKSTATES}${name}.json`));
    const state: BlockState = { name: id, properties: defaultProperties(properties) };
    const resolved = resolver.resolve(state);
    const elements: ModelElement[] = [];
    let particle: string | undefined;
    if (resolved.kind === 'block') {
      for (const part of resolved.parts) {
        elements.push(...placeElements(part[0].model.elements, part[0].placement));
        particle ??= part[0].model.textures['particle'];
      }
    }
    const taggedShape = shapeTags.find(([members]) => members.has(id))?.[1];
    const shape = taggedShape ?? shapeFromName(name) ?? shapeFromModel(elements, properties);

    let look: Appearance = drawnAppearance(elements, shape === 'pillar' ? SIDES : TOP_AND_SIDES, texture, (i) => tintFor(state, i));
    let sampled: CatalogBlock['sampled'] = 'model';
    if (look.coverage === 0) {
      // No geometry: a block entity or fluid (drawn from a texture) or an invisible block.
      const fallback = fallbackTexture(name) ?? (particle === undefined ? undefined : { id: particle, region: undefined });
      const image = fallback === undefined || fallback.id.startsWith('minecraft:item/') ? undefined : texture(fallback.id);
      if (fallback !== undefined && image !== undefined) {
        look = textureAppearance(fallback.id, image, tintFor(state, 0), fallback.region);
        sampled = 'texture';
      } else sampled = 'none';
    }

    blocks.set(id, {
      id,
      name: lang[`block.minecraft.${name}`] ?? titleCase(name),
      family: families.get(name)!,
      shape,
      properties,
      color: look.color,
      value: look.value,
      hue: look.hue,
      chroma: look.chroma,
      busy: look.busy,
      coverage: look.coverage,
      texture: look.texture,
      sampled,
    });
  }

  // Shaped variants: `spruce_stairs` → base `spruce_planks`, and `spruce_planks.variants.stairs`.
  const familyOfName = (n: string) => families.get(n);
  for (const block of blocks.values()) {
    if (!SHAPED.has(block.shape)) continue;
    const base = shapedBase(block.id.slice('minecraft:'.length), context, familyOfName);
    if (base === undefined) continue;
    const baseId = `minecraft:${base}`;
    const baseBlock = blocks.get(baseId)!;
    const variants = (baseBlock.variants ??= {});
    if (variants[block.shape] !== undefined) continue; // first (alphabetical) wins
    variants[block.shape] = block.id;
    block.base = baseId;
  }

  const byFamily = new Map<string, CatalogBlock[]>();
  for (const block of blocks.values()) {
    const list = byFamily.get(block.family) ?? [];
    list.push(block);
    byFamily.set(block.family, list);
  }
  const familyRecords: Record<string, CatalogFamily> = {};
  for (const familyId of [...byFamily.keys()].sort()) {
    const members = byFamily.get(familyId)!;
    familyRecords[familyId] = familyRecord(familyId, members, lang);
  }

  const blockRecords: Record<string, CatalogBlock> = {};
  for (const id of [...blocks.keys()].sort()) blockRecords[id] = blocks.get(id)!;
  return { format: CATALOG_FORMAT, version, families: familyRecords, blocks: blockRecords };
}

function familyRecord(id: string, members: readonly CatalogBlock[], lang: Readonly<Record<string, string>>): CatalogFamily {
  const byName = new Map(members.map((m) => [m.id.slice('minecraft:'.length), m]));
  const solid = members.filter((m) => m.shape === 'full' || m.shape === 'pillar');
  const representative =
    [id, `${id}_planks`, `${id}_block`, `${id}s`].map((n) => byName.get(n)).find((m) => m !== undefined) ??
    [...solid].sort((a, b) => variantCount(b) - variantCount(a))[0] ??
    members.find((m) => m.sampled !== 'none') ??
    members[0]!;
  const values = (solid.length > 0 ? solid : members).map((m) => m.value);
  const shapes: Partial<Record<Shape, string[]>> = {};
  for (const shape of SHAPES) {
    const ids = members.filter((m) => m.shape === shape).map((m) => m.id);
    if (ids.length > 0) shapes[shape] = ids;
  }
  return {
    id,
    name: lang[`block.minecraft.${id}`] ?? titleCase(id),
    color: representative.color,
    value: representative.value,
    hue: representative.hue,
    chroma: representative.chroma,
    representative: representative.id,
    valueRange: [Math.min(...values), Math.max(...values)],
    shapes,
    members: members.map((m) => m.id).sort(),
  };
}

function variantCount(block: CatalogBlock): number {
  return Object.keys(block.variants ?? {}).length;
}

/** Head front of a 64-px-wide skin sheet (8×8 at 8, 8), as fractions of a 64×32 or 64×64 sheet. */
const FACE_64x32: TextureRegion = [8 / 64, 8 / 32, 16 / 64, 16 / 32];
const FACE_64x64: TextureRegion = [8 / 64, 8 / 64, 16 / 64, 16 / 64];
const SKULLS: Readonly<Record<string, { id: string; region: TextureRegion }>> = {
  skeleton_skull: { id: 'minecraft:entity/skeleton/skeleton', region: FACE_64x32 },
  wither_skeleton_skull: { id: 'minecraft:entity/skeleton/wither_skeleton', region: FACE_64x32 },
  creeper_head: { id: 'minecraft:entity/creeper/creeper', region: FACE_64x32 },
  zombie_head: { id: 'minecraft:entity/zombie/zombie', region: FACE_64x64 },
  piglin_head: { id: 'minecraft:entity/piglin/piglin', region: FACE_64x64 },
  player_head: { id: 'minecraft:entity/player/wide/steve', region: FACE_64x64 },
  dragon_head: { id: 'minecraft:entity/enderdragon/dragon', region: [0, 0, 1, 1] },
};

/**
 * Textures for block-entity blocks whose model has no geometry and a misleading particle: a banner
 * reads as its wool, a head as the face of its mob's skin (the default skin for player heads).
 */
function fallbackTexture(name: string): { id: string; region: TextureRegion | undefined } | undefined {
  const banner = /^(.+?)_(wall_)?banner$/.exec(name);
  if (banner) return { id: `minecraft:block/${banner[1]}_wool`, region: undefined };
  return SKULLS[name.replace('_wall_', '_')];
}

function shapeFromName(name: string): Shape | undefined {
  if (name.endsWith('_pane')) return 'pane';
  if (name.endsWith('_carpet')) return 'carpet';
  return undefined;
}

/**
 * `full` when unrotated model faces cover all six sides of the cube (each side by a face lying on
 * it and spanning the whole 16×16), `pillar` when the block also has an `axis` property.
 */
function shapeFromModel(elements: readonly ModelElement[], properties: Readonly<Record<string, readonly string[]>>): Shape {
  const sides = new Set<string>();
  for (const element of elements) {
    if (element.rotation !== undefined) continue;
    const spans = (k: number) => element.from[k]! <= 0 && element.to[k]! >= 16;
    for (const dir of Object.keys(element.faces)) {
      const [axis, outer] = SIDE_PLANES[dir as keyof typeof SIDE_PLANES];
      const onSide = outer ? element.to[axis]! >= 16 : element.from[axis]! <= 0;
      if (onSide && [0, 1, 2].every((k) => k === axis || spans(k))) sides.add(dir);
    }
  }
  if (sides.size < 6) return 'other';
  return properties['axis']?.includes('y') ? 'pillar' : 'full';
}

/** For each side: the axis it is perpendicular to and whether it lies at 16 (true) or 0. */
const SIDE_PLANES = {
  down: [1, false],
  up: [1, true],
  north: [2, false],
  south: [2, true],
  west: [0, false],
  east: [0, true],
} as const;

/** Properties and values a blockstate file mentions, in the order it mentions them (numbers sorted). */
export function blockProperties(json: unknown): Record<string, string[]> {
  const found = new Map<string, string[]>();
  const add = (key: string, value: unknown) => {
    const list = found.get(key) ?? [];
    for (const v of String(value).split('|')) if (!list.includes(v)) list.push(v);
    found.set(key, list);
  };
  const walk = (when: unknown) => {
    if (typeof when !== 'object' || when === null) return;
    for (const [key, value] of Object.entries(when as Record<string, unknown>)) {
      if ((key === 'OR' || key === 'AND') && Array.isArray(value)) value.forEach(walk);
      else add(key, value);
    }
  };
  if (typeof json === 'object' && json !== null) {
    const file = json as { variants?: Record<string, unknown>; multipart?: { when?: unknown }[] };
    if (file.variants !== undefined) {
      for (const key of Object.keys(file.variants)) {
        if (key === '') continue;
        for (const pair of key.split(',')) {
          const eq = pair.indexOf('=');
          if (eq > 0) add(pair.slice(0, eq), pair.slice(eq + 1));
        }
      }
    } else if (Array.isArray(file.multipart)) {
      for (const item of file.multipart) walk(item?.when);
    }
  }
  const out: Record<string, string[]> = {};
  for (const [key, values] of found) {
    out[key] = values.every((v) => /^-?\d+$/.test(v)) ? [...values].sort((a, b) => Number(a) - Number(b)) : values;
  }
  return out;
}

const CONNECTIONS = new Set(['north', 'east', 'south', 'west', 'up', 'down']);
const CONNECTED = ['true', 'tall', 'low', 'side'];
const PLAIN = ['y', 'straight', 'bottom', 'lower', 'single', 'floor', 'false', 'none', '0', '1'];

/**
 * The state whose model stands for the block: upright, unconnected-looking, closed, unlit, bottom
 * half; but with connection properties on, so fences and walls show their arms and mushroom blocks
 * their cap.
 */
export function defaultProperties(properties: Readonly<Record<string, readonly string[]>>): Record<string, string> {
  const state: Record<string, string> = {};
  for (const [key, values] of Object.entries(properties)) {
    const preferred = CONNECTIONS.has(key) ? CONNECTED : PLAIN;
    state[key] = preferred.find((v) => values.includes(v)) ?? values[0]!;
  }
  return state;
}

/** Reads block tags, following `#tag` references. */
class TagReader {
  private readonly cache = new Map<string, Set<string>>();
  private readonly assets: AssetSource;

  constructor(assets: AssetSource) {
    this.assets = assets;
  }

  /** Namespaced block IDs in `minecraft:<name>`. Empty when the tag doesn't exist. */
  get(name: string, seen: readonly string[] = []): Set<string> {
    const hit = this.cache.get(name);
    if (hit) return hit;
    const ids = new Set<string>();
    const json = readJson(this.assets, `data/minecraft/tags/block/${name}.json`) as { values?: unknown[] } | undefined;
    for (const entry of json?.values ?? []) {
      const raw = typeof entry === 'string' ? entry : (entry as { id?: unknown })?.id;
      if (typeof raw !== 'string') continue;
      const ref = raw.includes(':') || raw.startsWith('#') ? raw : `minecraft:${raw}`;
      if (ref.startsWith('#')) {
        const inner = ref.slice(1).replace(/^minecraft:/, '');
        if (!seen.includes(inner)) for (const id of this.get(inner, [...seen, name])) ids.add(id);
      } else ids.add(ref);
    }
    this.cache.set(name, ids);
    return ids;
  }
}
