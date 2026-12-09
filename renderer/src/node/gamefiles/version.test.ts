import { existsSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { parseVersionJson, readClientJarVersion } from './version.ts';

const JAR = join(homedir(), 'MultiMC/libraries/com/mojang/minecraft/26.3/minecraft-26.3-client.jar');

describe('version.json', () => {
  it('reads the data version from a jar', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tuff-kit-version-'));
    const jar = join(dir, 'client.jar');
    await writeFile(jar, zipSync({ 'version.json': strToU8(JSON.stringify({ id: '26.3', world_version: 5023, protocol_version: 777, stable: true })) }));
    expect(await readClientJarVersion(jar)).toEqual({ id: '26.3', dataVersion: 5023, protocolVersion: 777, stable: true });
  });

  it('says what is wrong', async () => {
    expect(() => parseVersionJson('{', 'x.jar')).toThrow(/x.jar: version.json is not valid JSON/);
    expect(() => parseVersionJson('{"id":"26.3"}', 'x.jar')).toThrow(/no "world_version"/);
    const dir = await mkdtemp(join(tmpdir(), 'tuff-kit-version-'));
    const jar = join(dir, 'other.jar');
    await writeFile(jar, zipSync({ 'a.txt': strToU8('a') }));
    await expect(readClientJarVersion(jar)).rejects.toThrow(/has no version.json/);
  });

  it.skipIf(!existsSync(JAR))('26.3 is data version 5023, as Litematica saved in the samples', async () => {
    expect(await readClientJarVersion(JAR)).toMatchObject({ id: '26.3', dataVersion: 5023 });
  });
});
