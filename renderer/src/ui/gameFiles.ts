import type { StartupInfo } from '../preload/api.ts';
import type { GameFiles } from './content/buildContent.ts';

/** Fetches the client jar's bytes once. Rejects with a message fit for the user. */
export async function loadGameFiles(startup: StartupInfo): Promise<GameFiles> {
  const status = startup.gameFiles;
  if (!status.ok) throw new Error(status.message);
  const response = await fetch(status.url);
  if (!response.ok) throw new Error(`Could not read the client jar at ${status.jar.path} (${response.status})`);
  const jarBytes = new Uint8Array(await response.arrayBuffer());
  return { targetVersion: startup.targetVersion, jar: status.jar, jarBytes };
}
