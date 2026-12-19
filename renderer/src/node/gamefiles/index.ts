import { stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import type { ClientJar } from '../../core/types.ts';
import { downloadVerified, findClientDownload } from './download.ts';
import { cacheDirFor, launcherCandidates, type Machine } from './locations.ts';

export { launcherCandidates, type Candidate, type Machine } from './locations.ts';

export interface LocateOptions {
  /** Target version, e.g. '26.3'. */
  version: string;
  /** The --client-jar flag. */
  explicitPath?: string;
  /** Default true. */
  allowDownload?: boolean;
  onProgress?: (received: number, total: number | undefined) => void;
}

/** The machine plus `fetch`; tests pass their own. */
export interface LocateEnvironment extends Machine {
  readonly fetch: typeof fetch;
}

export function currentEnvironment(): LocateEnvironment {
  return { platform: process.platform, home: homedir(), env: process.env, fetch: globalThis.fetch };
}

/** tuff-kit's cache folder for a Target version; the jar in it is `client.jar`. */
export function cacheDir(version: string, environment: Machine = currentEnvironment()): string {
  return cacheDirFor(version, environment);
}

/** Release preparation needs to try the next installation if a jar has the wrong data version. */
export function localClientCandidates(version: string, machine: Machine = currentEnvironment()): ClientJar[] {
  return [
    ...launcherCandidates(version, machine).map(({path}) => ({version, path, origin:'launcher' as const})),
    {version, path:path.join(cacheDir(version, machine), 'client.jar'), origin:'cache'},
  ];
}

/**
 * Finds the client jar for a Target version: the explicit path, then launcher
 * folders, then tuff-kit's cache, then a download from Mojang into the cache.
 * Rejects with a message fit to show the user when none of these works.
 */
export async function locateClientJar(
  options: LocateOptions,
  environment: LocateEnvironment = currentEnvironment(),
): Promise<ClientJar> {
  const { version } = options;
  if (options.explicitPath !== undefined) {
    const file = path.resolve(options.explicitPath);
    if (!(await isFile(file))) throw new Error(`No client jar at ${file} (given with --client-jar).`);
    return { version, path: file, origin: 'flag' };
  }

  const candidates = localClientCandidates(version, environment);
  for (const candidate of candidates) {
    if (await isFile(candidate.path)) return candidate;
  }

  if (options.allowDownload === false) {
    const searched = candidates.map(c => `  ${c.path}`).join('\n');
    throw new Error(
      `Couldn't find the Minecraft ${version} client jar, and downloading is turned off. ` +
        `Install ${version} in a launcher, or pass --client-jar <path>. Looked in:\n${searched}`,
    );
  }
  const cached = path.join(cacheDir(version, environment), 'client.jar');
  const download = await findClientDownload(version, environment.fetch);
  await downloadVerified(download, cached, environment.fetch, options.onProgress);
  return { version, path: cached, origin: 'download' };
}

async function isFile(file: string): Promise<boolean> {
  try {
    const info = await stat(file);
    return info.isFile() && info.size > 0;
  } catch {
    return false;
  }
}
