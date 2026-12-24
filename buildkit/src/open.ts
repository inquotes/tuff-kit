/**
 * Opening a Build from its folder: the Brief, its Palette, the block catalog and the data version,
 * so a build script starts with one line:
 *
 *   const build = await openBuild(import.meta.dirname);
 */

import { basename, dirname, join, resolve } from 'node:path';
import { TARGET_VERSION } from '../../renderer/src/core/targetVersion.ts';
import { loadCatalog } from '../../renderer/src/node/catalog/index.ts';
import { targetDataVersion } from '../../renderer/src/node/gamefiles/version.ts';
import { readBuild, readPalette } from '../../renderer/src/node/workspace/index.ts';
import { LAYOUT, type Palette } from '../../renderer/src/core/workspace/index.ts';
import { BuildError } from './blocks.ts';
import { Build } from './build.ts';

export interface OpenOptions {
  /** A Minecraft client jar other than the one found by itself. */
  readonly clientJar?: string;
}

/** The Workspace a Build folder belongs to: `<workspace>/builds/<name>`. */
export function workspaceOf(buildDir: string): string {
  const parent = dirname(resolve(buildDir));
  if (basename(parent) !== LAYOUT.builds) {
    throw new BuildError(`${resolve(buildDir)} is not a Build folder: a Build lives in <workspace>/${LAYOUT.builds}/<name>/`);
  }
  return dirname(parent);
}

/** Reads the Build in `dir` (the folder holding brief.md, usually `import.meta.dirname`). */
export async function openBuild(dir: string, options: OpenOptions = {}): Promise<Build> {
  const buildDir = resolve(dir);
  const workspace = workspaceOf(buildDir);
  const folder = await readBuild(buildDir);
  if (folder.brief === undefined) throw new BuildError(`Can't read the Brief: ${folder.briefProblem ?? 'unknown problem'}`);
  const brief = folder.brief;
  let palette: Palette | undefined;
  try {
    if (brief.palette) palette = await readPalette(workspace, brief.palette);
  } catch (e) {
    throw new BuildError(`The Brief names Palette "${brief.palette}", which can't be read from ${join(workspace, LAYOUT.palettes)}: ${(e as Error).message}`);
  }
  const version = TARGET_VERSION;
  const [{ catalog }, dataVersion] = await Promise.all([
    loadCatalog({ version, ...(options.clientJar === undefined ? {} : { clientJar: options.clientJar }) }),
    targetDataVersion({ version, ...(options.clientJar === undefined ? {} : { explicitPath: options.clientJar }) }),
  ]);
  const build = new Build({ catalog, brief, palette, dataVersion, dir: buildDir });
  if (palette && palette.version !== version) build.warn(`The ${palette.name} Palette was picked for ${palette.version}; blocks are checked against the Target version ${version}`);
  return build;
}
