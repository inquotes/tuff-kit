/**
 * The block catalog on disk: `blocks.json` in tuff-kit's cache folder for a Target version
 * (`~/.cache/tuff-kit/26.3/blocks.json`), built from the client jar when missing or stale and read
 * back otherwise. Agents read that file directly during a Run. Never committed.
 */

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openZip } from '../../core/assets/zip.ts';
import { buildCatalog, CATALOG_FORMAT, FAMILY_OVERRIDES, parseCatalog, serializeCatalog, type Catalog } from '../../core/catalog/index.ts';
import type { ClientJar } from '../../core/types.ts';
import { cacheDir, currentEnvironment, locateClientJar, type LocateEnvironment } from '../gamefiles/index.ts';

export interface LoadCatalogOptions {
  /** Target version, `26.3`. */
  readonly version: string;
  /** A client jar to use instead of looking for one (the --client-jar flag). */
  readonly clientJar?: string;
  /** Build even when the cached file is current. */
  readonly rebuild?: boolean;
  /** Passed to `locateClientJar`; default true. */
  readonly allowDownload?: boolean;
}

export interface LoadedCatalog {
  readonly catalog: Catalog;
  /** The `blocks.json` it was read from or written to. */
  readonly path: string;
  readonly jar: ClientJar;
  /** True when it was built now; false when the cached file was current. */
  readonly built: boolean;
  /** How long building took (reading the jar included), in ms; 0 when read from the cache. */
  readonly buildMs: number;
}

/** What a `blocks.json` was built from, written at its top as `builtFrom`. A mismatch means rebuild. */
interface BuiltFrom {
  readonly jar: string;
  readonly jarSize: number;
  readonly jarModified: number;
  readonly rules: string;
}

/** Where the catalog for a Target version lives. */
export function catalogPath(version: string, environment: LocateEnvironment = currentEnvironment()): string {
  return path.join(cacheDir(version, environment), 'blocks.json');
}

/**
 * The catalog for a Target version: read from `blocks.json` when that file was built from the same
 * jar (path, size, modification time) with the same catalog format and rules, built and written
 * otherwise.
 */
export async function loadCatalog(
  options: LoadCatalogOptions,
  environment: LocateEnvironment = currentEnvironment(),
): Promise<LoadedCatalog> {
  const jar = await locateClientJar(
    { version: options.version, explicitPath: options.clientJar, allowDownload: options.allowDownload },
    environment,
  );
  const file = catalogPath(options.version, environment);
  const info = await stat(jar.path);
  const want: BuiltFrom = { jar: jar.path, jarSize: info.size, jarModified: Math.round(info.mtimeMs), rules: rulesFingerprint() };

  if (options.rebuild !== true) {
    const cached = await readCached(file, want);
    if (cached !== undefined) return { catalog: cached, path: file, jar, built: false, buildMs: 0 };
  }

  const t0 = performance.now();
  const assets = openZip(new Uint8Array(await readFile(jar.path)), `client jar ${options.version}`);
  const catalog = buildCatalog(assets, options.version);
  const buildMs = performance.now() - t0;

  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, serializeCatalog(catalog, { builtFrom: want }));
  await rename(temporary, file);
  return { catalog, path: file, jar, built: true, buildMs };
}

async function readCached(file: string, want: BuiltFrom): Promise<Catalog | undefined> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return undefined;
  }
  try {
    const head = JSON.parse(text) as { format?: unknown; builtFrom?: Partial<BuiltFrom> };
    const had = head.builtFrom ?? {};
    const same =
      head.format === CATALOG_FORMAT &&
      had.jar === want.jar &&
      had.jarSize === want.jarSize &&
      had.jarModified === want.jarModified &&
      had.rules === want.rules;
    return same ? parseCatalog(text) : undefined;
  } catch {
    return undefined; // unreadable: rebuild over it
  }
}

let fingerprint: string | undefined;

/**
 * A hash of everything that decides the catalog's content besides the jar: the format number, the
 * Family overrides, and the source of `core/catalog/` (so a rule change rebuilds) when it can be
 * read, which it can wherever the code runs from the checkout.
 */
export function rulesFingerprint(): string {
  if (fingerprint !== undefined) return fingerprint;
  const hash = createHash('sha256');
  hash.update(`format ${CATALOG_FORMAT}\n${JSON.stringify(FAMILY_OVERRIDES)}\n`);
  try {
    const dir = fileURLToPath(new URL('../../core/catalog/', import.meta.url));
    for (const name of readdirSync(dir).filter((n) => n.endsWith('.ts') && !n.endsWith('.test.ts')).sort()) {
      hash.update(`${name}\n`);
      hash.update(readFileSync(path.join(dir, name)));
    }
  } catch {
    // Bundled (no sources next to the code): the format number and overrides have to do.
  }
  fingerprint = hash.digest('hex').slice(0, 16);
  return fingerprint;
}
