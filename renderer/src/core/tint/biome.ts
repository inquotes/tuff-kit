import type { AssetSource } from '../types.ts';
import { colorMapLookup, readColorMap } from './colormap.ts';

/** The four colours a biome hands to tinted blocks, as 0xRRGGBB. */
export interface BiomeColors {
  readonly grass: number;
  readonly foliage: number;
  readonly dryFoliage: number;
  readonly water: number;
}

interface BiomeClimate {
  temperature: number;
  downfall: number;
  water: number;
  grassOverride?: number;
  foliageOverride?: number;
  dryFoliageOverride?: number;
}

// 26.3's data/minecraft/worldgen/biome/plains.json, used when the source has no data files.
const PLAINS: BiomeClimate = { temperature: 0.8, downfall: 0.4, water: 0x3f76e4 };

// What the game returns when the colour-map index falls outside the image.
const MAP_FALLBACK = { grass: 0xff00ff, foliage: 0x48b518, dryFoliage: 0x5c3b32 } as const;

// Plains' colour-map results in the 26.3 jar (checked by the real-jar test), for sources
// without colour maps such as test fixtures.
const PLAINS_MAPPED = { grass: 0x91bd59, foliage: 0x77ab2f, dry_foliage: 0xa37546 } as const;

/**
 * Colours for one biome, computed like the game: an override from the biome's `effects` when
 * present, otherwise a colour-map lookup from the biome's base temperature and downfall.
 * Reads `data/<ns>/worldgen/biome/<id>.json` from `source` (the client jar carries it) and the
 * colour maps from `textures/colormap/`. Grass colour modifiers (dark forest, swamp) are not
 * applied: only plains is used.
 */
export function biomeColors(source: AssetSource, biome = 'minecraft:plains'): BiomeColors {
  const climate = readClimate(source, biome);
  const lookup = (name: 'grass' | 'foliage' | 'dry_foliage', fallback: number): number => {
    const map = readColorMap(source, name);
    if (map) return colorMapLookup(map, climate.temperature, climate.downfall, fallback);
    if (climate === PLAINS) return PLAINS_MAPPED[name];
    throw new Error(`${source.label}: missing colormap/${name}.png`);
  };
  return {
    grass: climate.grassOverride ?? lookup('grass', MAP_FALLBACK.grass),
    foliage: climate.foliageOverride ?? lookup('foliage', MAP_FALLBACK.foliage),
    dryFoliage: climate.dryFoliageOverride ?? lookup('dry_foliage', MAP_FALLBACK.dryFoliage),
    water: climate.water,
  };
}

function readClimate(source: AssetSource, biome: string): BiomeClimate {
  const [ns, id] = biome.includes(':') ? biome.split(':', 2) as [string, string] : ['minecraft', biome];
  const bytes = source.read(`data/${ns}/worldgen/biome/${id}.json`);
  if (!bytes) {
    if (biome === 'minecraft:plains' || biome === 'plains') return PLAINS;
    throw new Error(`${source.label}: no biome ${biome}`);
  }
  const json = JSON.parse(new TextDecoder().decode(bytes)) as {
    temperature?: number;
    downfall?: number;
    effects?: Record<string, unknown>;
  };
  const effects = json.effects ?? {};
  return {
    temperature: json.temperature ?? PLAINS.temperature,
    downfall: json.downfall ?? PLAINS.downfall,
    water: parseColor(effects['water_color']) ?? PLAINS.water,
    grassOverride: parseColor(effects['grass_color']),
    foliageOverride: parseColor(effects['foliage_color']),
    dryFoliageOverride: parseColor(effects['dry_foliage_color']),
  };
}

/** Biome colours are `"#rrggbb"` strings in 26.x and plain ints in older data. */
function parseColor(value: unknown): number | undefined {
  if (typeof value === 'number') return value & 0xffffff;
  if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) return parseInt(value.slice(1), 16);
  return undefined;
}
