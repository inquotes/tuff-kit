import { createHash, randomBytes } from 'node:crypto';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import path from 'node:path';

export const VERSION_MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';

export interface ClientDownload {
  readonly url: string;
  readonly sha1: string;
  readonly size: number;
}

/** Looks a version up in Mojang's manifest and returns where its client jar is. */
export async function findClientDownload(version: string, fetchFn: typeof fetch): Promise<ClientDownload> {
  const manifest = (await getJson(fetchFn, VERSION_MANIFEST_URL, "Mojang's version manifest")) as {
    versions?: { id?: unknown; url?: unknown }[];
  };
  const entry = manifest.versions?.find((v) => v.id === version);
  if (!entry || typeof entry.url !== 'string') {
    throw new Error(`Minecraft ${version} isn't in Mojang's version list, so its client jar can't be downloaded.`);
  }
  const meta = (await getJson(fetchFn, entry.url, `the ${version} version file`)) as {
    downloads?: { client?: { url?: unknown; sha1?: unknown; size?: unknown } };
  };
  const client = meta.downloads?.client;
  if (!client || typeof client.url !== 'string' || typeof client.sha1 !== 'string' || typeof client.size !== 'number') {
    throw new Error(`Mojang's ${version} version file has no client download.`);
  }
  return { url: client.url, sha1: client.sha1.toLowerCase(), size: client.size };
}

/**
 * Downloads to a temporary file next to `target`, checks size and SHA-1, then
 * renames it into place, so `target` is either absent or a complete jar.
 */
export async function downloadVerified(
  download: ClientDownload,
  target: string,
  fetchFn: typeof fetch,
  onProgress?: (received: number, total: number | undefined) => void,
): Promise<void> {
  await mkdir(path.dirname(target), { recursive: true });
  const partial = `${target}.${randomBytes(6).toString('hex')}.part`;
  try {
    const response = await fetchOrExplain(fetchFn, download.url, 'the client jar');
    if (!response.body) throw new Error('Downloading the client jar failed: empty response.');
    const hash = createHash('sha1');
    const file = await open(partial, 'w');
    let received = 0;
    try {
      const reader = response.body.getReader();
      onProgress?.(0, download.size);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        hash.update(value);
        await file.write(value);
        received += value.length;
        onProgress?.(received, download.size);
      }
    } finally {
      await file.close();
    }
    const sha1 = hash.digest('hex');
    if (received !== download.size || sha1 !== download.sha1) {
      throw new Error(
        `The downloaded client jar is corrupt (expected ${download.size} bytes with SHA-1 ${download.sha1}, ` +
          `got ${received} bytes with SHA-1 ${sha1}). Try again.`,
      );
    }
    await rename(partial, target);
  } finally {
    await rm(partial, { force: true });
  }
}

async function fetchOrExplain(fetchFn: typeof fetch, url: string, what: string): Promise<Response> {
  let response: Response;
  try {
    response = await fetchFn(url);
  } catch (error) {
    throw new Error(`Couldn't download ${what} from ${url}: ${(error as Error).message}`);
  }
  if (!response.ok) throw new Error(`Couldn't download ${what} from ${url}: HTTP ${response.status}`);
  return response;
}

async function getJson(fetchFn: typeof fetch, url: string, what: string): Promise<unknown> {
  const response = await fetchOrExplain(fetchFn, url, what);
  try {
    return await response.json();
  } catch {
    throw new Error(`${what} at ${url} isn't valid JSON.`);
  }
}
