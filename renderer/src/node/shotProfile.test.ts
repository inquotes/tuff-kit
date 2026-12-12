import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { spawnHeadless } from './shotProfile.ts';

it.each([0, 1])('keeps the profile until the child exits with code %i, then removes it', async (code) => {
  const script = `
    const profile = process.env.TUFFKIT_SHOT_PROFILE;
    require('node:fs').writeFileSync(require('node:path').join(profile, 'Preferences'), '{}');
    process.stdout.write(profile);
    process.stdin.once('end', () => process.exitCode = ${code}).resume();
  `;
  const child = spawnHeadless(process.execPath, ['-e', script], { stdio: 'pipe' });
  const closed = once(child, 'close');
  let profile: string;
  try {
    const [data] = await once(child.stdout!, 'data');
    profile = String(data);
    expect(existsSync(join(profile, 'Preferences'))).toBe(true);
  } finally {
    child.stdin!.end();
  }
  expect(await closed).toEqual([code, null]);
  await expect.poll(() => existsSync(profile)).toBe(false);
});
