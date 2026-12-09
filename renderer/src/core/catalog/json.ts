import { CATALOG_FORMAT, type Catalog, type CatalogBlock, type CatalogFamily } from './types.ts';

/** What `serializeCatalog` puts at the top of the file for whoever opens it. */
const ABOUT =
  'tuff-kit block catalog, generated from the client jar; never edit. One Family or block per line, so grep works: ' +
  'grep \'^    "spruce"\' finds the Spruce Family, grep \'"family":"spruce"\' its blocks. ' +
  'families: id -> name, look of its representative block (color sRGB, value = CIELAB L* 0-100, hue in degrees, chroma), ' +
  'valueRange of its full blocks, shapes (shape -> member ids) and members. ' +
  'blocks: id -> name, family, shape, base (full block a shaped block is cut from), variants (shape -> shaped block), ' +
  'properties (as the blockstate file shows them), color/value/hue/chroma, busy (0 flat - 1 noisy), coverage (0-1), ' +
  'texture sampled. Family ids are what Palette files list.';

const FAMILY_KEYS: readonly (keyof CatalogFamily)[] = [
  'name', 'color', 'value', 'hue', 'chroma', 'valueRange', 'representative', 'shapes', 'members',
];
const BLOCK_KEYS: readonly (keyof CatalogBlock)[] = [
  'name', 'family', 'shape', 'base', 'variants', 'color', 'value', 'hue', 'chroma', 'busy', 'coverage',
  'texture', 'sampled', 'properties',
];

/**
 * The catalog as JSON, Families first, one Family or block per line. `extra` adds top-level
 * fields after `version` (the Node loader records what the catalog was built from).
 */
export function serializeCatalog(catalog: Catalog, extra: Readonly<Record<string, unknown>> = {}): string {
  const head: Record<string, unknown> = { about: ABOUT, format: catalog.format, version: catalog.version, ...extra };
  const lines = ['{'];
  for (const [key, value] of Object.entries(head)) lines.push(`  ${JSON.stringify(key)}: ${JSON.stringify(value)},`);
  lines.push(`  "counts": ${JSON.stringify({ families: Object.keys(catalog.families).length, blocks: Object.keys(catalog.blocks).length })},`);
  lines.push(...section('families', catalog.families, FAMILY_KEYS, 'id'), '  },');
  lines.push(...section('blocks', catalog.blocks, BLOCK_KEYS, 'id'), '  }');
  lines.push('}', '');
  return lines.join('\n');
}

function section<T extends object>(
  name: string,
  records: Readonly<Record<string, T>>,
  keys: readonly (keyof T)[],
  idKey: keyof T,
): string[] {
  const lines = [`  ${JSON.stringify(name)}: {`];
  const entries = Object.entries(records);
  entries.forEach(([id, record], index) => {
    const ordered: Record<string, unknown> = {};
    for (const key of keys) if (key !== idKey && record[key] !== undefined) ordered[key as string] = record[key];
    lines.push(`    ${JSON.stringify(id)}: ${JSON.stringify(ordered)}${index < entries.length - 1 ? ',' : ''}`);
  });
  return lines;
}

/** Reads a catalog written by `serializeCatalog`. Throws when it isn't one, or is of another format. */
export function parseCatalog(text: string): Catalog {
  const json = JSON.parse(text) as {
    format?: unknown;
    version?: unknown;
    families?: Record<string, Omit<CatalogFamily, 'id'>>;
    blocks?: Record<string, Omit<CatalogBlock, 'id'>>;
  };
  if (json.format !== CATALOG_FORMAT) throw new Error(`block catalog format ${String(json.format)}, expected ${CATALOG_FORMAT}`);
  if (typeof json.version !== 'string' || json.families === undefined || json.blocks === undefined) {
    throw new Error('not a block catalog (no version, families or blocks)');
  }
  const families: Record<string, CatalogFamily> = {};
  for (const [id, family] of Object.entries(json.families)) families[id] = { id, ...family };
  const blocks: Record<string, CatalogBlock> = {};
  for (const [id, block] of Object.entries(json.blocks)) blocks[id] = { id, ...block };
  return { format: CATALOG_FORMAT, version: json.version, families, blocks };
}
