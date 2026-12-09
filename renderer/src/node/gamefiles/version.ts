import { readFile } from 'node:fs/promises';
import { openZip } from '../../core/assets/index.ts';
import { locateClientJar, type LocateEnvironment, type LocateOptions, currentEnvironment } from './index.ts';

/** What a client jar's root `version.json` says about its release. */
export interface GameVersion {
  /** Release ID (`26.3`). */
  readonly id: string;
  /** Minecraft's data version (`world_version`; 5023 for 26.3): what a Schematic's MinecraftDataVersion holds. */
  readonly dataVersion: number;
  readonly protocolVersion: number | undefined;
  readonly stable: boolean | undefined;
}

/** Parses a client jar's `version.json`. `label` names the file in error messages. */
export function parseVersionJson(text: string, label: string): GameVersion {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new Error(`${label}: version.json is not valid JSON (${(e as Error).message})`);
  }
  const o = (typeof json === 'object' && json !== null ? json : {}) as Record<string, unknown>;
  const id = o['id'];
  const world = o['world_version'];
  if (typeof id !== 'string' || id === '') throw new Error(`${label}: version.json has no "id"`);
  if (typeof world !== 'number' || !Number.isInteger(world) || world <= 0) throw new Error(`${label}: version.json has no "world_version" (data version)`);
  return {
    id,
    dataVersion: world,
    protocolVersion: typeof o['protocol_version'] === 'number' ? o['protocol_version'] : undefined,
    stable: typeof o['stable'] === 'boolean' ? o['stable'] : undefined,
  };
}

/** Reads `version.json` from the root of a client jar. */
export async function readClientJarVersion(jarPath: string): Promise<GameVersion> {
  const zip = openZip(await readFile(jarPath), jarPath);
  const bytes = zip.read('version.json');
  if (bytes === undefined) throw new Error(`${jarPath} has no version.json at its root; is it a Minecraft client jar?`);
  return parseVersionJson(new TextDecoder().decode(bytes), jarPath);
}

/**
 * The data version of a Target version, from its client jar (found as `locateClientJar` finds it).
 * Throws if the jar's own ID is a different release.
 */
export async function targetDataVersion(options: LocateOptions, environment: LocateEnvironment = currentEnvironment()): Promise<number> {
  const jar = await locateClientJar(options, environment);
  const info = await readClientJarVersion(jar.path);
  if (info.id !== options.version) throw new Error(`${jar.path} is Minecraft ${info.id}, not ${options.version}`);
  return info.dataVersion;
}
