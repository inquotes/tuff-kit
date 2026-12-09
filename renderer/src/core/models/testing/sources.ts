// Test-only AssetSources. Pure TypeScript: the caller reads the jar's bytes.
import { unzipSync } from 'fflate';
import type { AssetSource } from '../../types.ts';

const encoder = new TextEncoder();

/** Files given as JSON values, keyed by path. */
export function jsonSource(files: Record<string, unknown>): AssetSource {
  const bytes = new Map(Object.entries(files).map(([path, value]) => [path, encoder.encode(JSON.stringify(value))]));
  return {
    label: 'test',
    has: (path) => bytes.has(path),
    read: (path) => bytes.get(path),
    list: (prefix) => [...bytes.keys()].filter((p) => p.startsWith(prefix)),
  };
}

/**
 * A client jar's blockstates and models, unzipped eagerly. Texture PNGs are only listed
 * (`has` and `list` know them, `read` returns undefined) to keep it quick.
 */
export function jarSource(jar: Uint8Array): AssetSource {
  const names = new Set<string>();
  const files = unzipSync(jar, {
    filter: (file) => {
      if (!file.name.startsWith('assets/')) return false;
      names.add(file.name);
      return file.name.endsWith('.json') && /^assets\/[^/]+\/(blockstates|models)\//.test(file.name);
    },
  });
  return {
    label: 'client jar (test)',
    has: (path) => names.has(path),
    read: (path) => files[path],
    list: (prefix) => [...names].filter((p) => p.startsWith(prefix)),
  };
}
