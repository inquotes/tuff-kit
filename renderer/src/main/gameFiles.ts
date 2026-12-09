/**
 * Finds the client jar and serves its bytes to the window over a custom protocol,
 * so the tens of MB are fetched once as one ArrayBuffer instead of cloned over IPC.
 */

import { readFile } from 'node:fs/promises';
import { protocol } from 'electron';
import type { ClientJar } from '../core/types.ts';
import type { GameFilesStatus } from '../preload/api.ts';
import { locateClientJar } from '../node/gamefiles/index.ts';
import { TARGET_VERSION } from '../core/targetVersion.ts';

const SCHEME = 'tuffkit';
const CLIENT_JAR_URL = `${SCHEME}://game-files/client.jar`;

/** Must run before the app is ready. */
export function registerGameFilesScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  ]);
}

/** Must run after the app is ready. `jar` is read on each request, so it may resolve later. */
export function serveGameFiles(jar: Promise<ClientJar | undefined>): void {
  protocol.handle(SCHEME, async (request) => {
    const found = await jar;
    if (request.url !== CLIENT_JAR_URL || found === undefined) {
      return new Response('Not found', { status: 404 });
    }
    const bytes = await readFile(found.path);
    return new Response(bytes, {
      headers: { 'content-type': 'application/java-archive', 'access-control-allow-origin': '*' },
    });
  });
}

export async function findGameFiles(
  explicitPath: string | undefined,
  onProgress: (received: number, total: number | undefined) => void,
): Promise<GameFilesStatus> {
  try {
    const jar = await locateClientJar({
      version: TARGET_VERSION,
      ...(explicitPath === undefined ? {} : { explicitPath }),
      allowDownload: true,
      onProgress,
    });
    return { ok: true, jar, url: CLIENT_JAR_URL };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  }
}
