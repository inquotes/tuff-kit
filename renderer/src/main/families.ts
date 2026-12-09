/**
 * The Families for the Palette picker: read from the block catalog once, cut down to what the
 * picker shows, and kept in main for the rest of the session.
 *
 * The catalog normally comes from `blocks.json` in the per-version cache, which the `catalog`
 * command writes from the checkout. The app takes that file whenever it was built from the same
 * client jar, even if the checkout's catalog rules have moved on since: the bundled app can't
 * hash the rule sources the way the command does, and rewriting a cache file a Run may be
 * reading, just over a fingerprint, would be worse than a slightly older catalog in the picker.
 * Only when there is no usable file does the app build the catalog itself (and write it).
 */

import { readFile, stat } from 'node:fs/promises';
import { CATALOG_FORMAT, familiesByHue, familiesByValue, parseCatalog, SHAPES, type Catalog } from '../core/catalog/index.ts';
import type { ClientJar } from '../core/types.ts';
import { catalogPath, loadCatalog } from '../node/catalog/index.ts';
import type { FamilyEntry, FamilyListing } from '../preload/api.ts';

/** The picker's view of a catalog. */
export function familyListing(catalog: Catalog): Extract<FamilyListing, { ok: true }> {
  const families: FamilyEntry[] = Object.values(catalog.families)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((f) => ({
      id: f.id,
      name: f.name,
      color: f.color,
      value: f.value,
      hue: f.hue,
      chroma: f.chroma,
      valueRange: [f.valueRange[0], f.valueRange[1]] as const,
      shapes: SHAPES.filter((s) => (f.shapes[s]?.length ?? 0) > 0),
      members: f.members
        .map((id) => catalog.blocks[id])
        .filter((b) => b !== undefined)
        .map((b) => ({ id: b.id, name: b.name, color: b.color, shape: b.shape, value: b.value }))
        .sort((a, b) => a.value - b.value || a.id.localeCompare(b.id)),
    }));
  return {
    ok: true,
    version: catalog.version,
    families,
    byHue: familiesByHue(catalog).map((f) => f.id),
    byValue: familiesByValue(catalog).map((f) => f.id),
  };
}

/** Loads the listing once; a failure isn't kept, so the next call tries again (a jar downloaded meanwhile). */
export class FamilyCache {
  private pending: Promise<FamilyListing> | undefined;

  constructor(private readonly load: () => Promise<Catalog>) {}

  get(): Promise<FamilyListing> {
    this.pending ??= this.load().then(
      (catalog) => familyListing(catalog),
      (error: unknown) => {
        this.pending = undefined;
        return { ok: false, message: error instanceof Error ? error.message : String(error) };
      },
    );
    return this.pending;
  }
}

/** The catalog for the app: the cached `blocks.json` when it is from this jar, else built now. */
export async function loadAppCatalog(jar: ClientJar, version: string): Promise<Catalog> {
  const cached = await readCachedForJar(catalogPath(version), jar);
  if (cached !== undefined) return cached;
  return (await loadCatalog({ version, clientJar: jar.path, allowDownload: false })).catalog;
}

/** `blocks.json` when it has this format and was built from this jar (path, size, time); the rules fingerprint is not compared. */
export async function readCachedForJar(file: string, jar: ClientJar): Promise<Catalog | undefined> {
  try {
    const [text, info] = await Promise.all([readFile(file, 'utf8'), stat(jar.path)]);
    const head = JSON.parse(text) as { format?: unknown; builtFrom?: { jar?: unknown; jarSize?: unknown; jarModified?: unknown } };
    const from = head.builtFrom ?? {};
    if (head.format !== CATALOG_FORMAT || from.jar !== jar.path || from.jarSize !== info.size || from.jarModified !== Math.round(info.mtimeMs)) return undefined;
    return parseCatalog(text);
  } catch {
    return undefined;
  }
}
