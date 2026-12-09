import type { AssetSource } from '../types.ts';

export type AssetKind = 'texture' | 'textureMeta' | 'model' | 'blockstate';

const LAYOUT: Record<AssetKind, { dir: string; ext: string }> = {
  texture: { dir: 'textures', ext: '.png' },
  textureMeta: { dir: 'textures', ext: '.png.mcmeta' },
  model: { dir: 'models', ext: '.json' },
  blockstate: { dir: 'blockstates', ext: '.json' },
};

/** Splits `minecraft:block/stone` into namespace and path; no namespace means `minecraft`. */
export function parseId(id: string): { namespace: string; path: string } {
  const colon = id.indexOf(':');
  if (colon < 0) return { namespace: 'minecraft', path: id };
  return { namespace: id.slice(0, colon) || 'minecraft', path: id.slice(colon + 1) };
}

/** Adds the `minecraft:` namespace when an ID has none. */
export function namespaced(id: string): string {
  const { namespace, path } = parseId(id);
  return `${namespace}:${path}`;
}

/**
 * Where a namespaced ID lives in a jar or pack:
 * `('minecraft:block/stone', 'texture')` → `assets/minecraft/textures/block/stone.png`,
 * `('stone', 'blockstate')` → `assets/minecraft/blockstates/stone.json`.
 */
export function assetPath(id: string, kind: AssetKind): string {
  const { namespace, path } = parseId(id);
  const { dir, ext } = LAYOUT[kind];
  return `assets/${namespace}/${dir}/${path}${ext}`;
}

const utf8 = new TextDecoder();

export function readText(source: AssetSource, path: string): string | undefined {
  const bytes = source.read(path);
  return bytes && utf8.decode(bytes);
}

/** Parses a JSON file; throws with the source and path in the message when it is malformed. */
export function readJson(source: AssetSource, path: string): unknown {
  const text = readText(source, path);
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${source.label}: ${path} is not valid JSON (${(error as Error).message})`);
  }
}
