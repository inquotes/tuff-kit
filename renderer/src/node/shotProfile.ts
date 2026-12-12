import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

export function createShotProfile(): string {
  return mkdtempSync(join(tmpdir(), 'tuff-kit-shot-'));
}

async function removeProfile(profile: string): Promise<void> {
  // Retry the whole operation. Recursive rm's built-in retries can multiply at each directory level.
  for (let attempt = 0; ; attempt++) {
    try {
      await rm(profile, { recursive: true, force: true });
      return;
    } catch (error) {
      if (attempt === 4) {
        console.warn('Could not remove temporary screenshot profile', error);
        return;
      }
      await wait(100 * (attempt + 1));
    }
  }
}

/** Chromium can still hold files open during Electron's quit event on Windows.
 * The launcher owns the profile and removes it once the process has closed. */
export function spawnHeadless(command: string, args: string[], options: SpawnOptions): ChildProcess {
  const profile = createShotProfile();
  const env: NodeJS.ProcessEnv = { ...process.env, TUFFKIT_SHOT_PROFILE: profile };
  delete env['ELECTRON_RUN_AS_NODE'];

  try {
    const child = spawn(command, args, { ...options, env });
    child.once('close', () => void removeProfile(profile));
    return child;
  } catch (error) {
    void removeProfile(profile);
    throw error;
  }
}
