import type { AssetSource } from '../types.ts';

/**
 * Layers sources so the first one that has a path wins: a resource pack first,
 * then the client jar, then tuff-kit's built-in files.
 */
export function stackSources(sources: readonly AssetSource[], label?: string): AssetSource {
  const layers = [...sources];
  const owner = (path: string) => layers.find((source) => source.has(path));
  return {
    label: label ?? layers.map((source) => source.label).join(' + '),
    has: (path) => owner(path) !== undefined,
    read: (path) => owner(path)?.read(path),
    list(prefix) {
      if (layers.length === 1) return layers[0]!.list(prefix);
      const paths = new Set<string>();
      for (const source of layers) for (const path of source.list(prefix)) paths.add(path);
      return [...paths].sort();
    },
  };
}

/** A source built from a plain path → bytes map; handy for built-in files and tests. */
export function memorySource(files: ReadonlyMap<string, Uint8Array> | Record<string, Uint8Array>, label: string): AssetSource {
  const map = files instanceof Map ? files : new Map(Object.entries(files));
  return {
    label,
    has: (path) => map.has(path),
    read: (path) => map.get(path),
    list: (prefix) => [...map.keys()].filter((path) => path.startsWith(prefix)).sort(),
  };
}
