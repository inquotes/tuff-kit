/**
 * What a folder is, as far as the app's Workspace setting goes: missing, not a Workspace yet,
 * or a Workspace (and whether its `buildkit` link works). Also the part of setting one up
 * that needs no tuff-kit checkout.
 */
import { lstat, mkdir, readdir, readFile, readlink, stat } from 'node:fs/promises';
import path from 'node:path';
import { LAYOUT } from '../../core/workspace/index.ts';

export type BuildkitLinkState =
  /** `node_modules/buildkit` points at a buildkit package. */
  | { readonly state: 'linked'; readonly target: string }
  /** No `node_modules/buildkit`: build scripts can't import buildkit yet. */
  | { readonly state: 'missing' }
  /** `node_modules/buildkit` exists but doesn't lead to a buildkit package (a moved checkout, say). */
  | { readonly state: 'broken'; readonly target: string };

export type FolderState =
  | { readonly state: 'missing'; readonly dir: string; readonly message: string }
  | {
      readonly state: 'not-a-workspace';
      readonly dir: string;
      /** Nothing in it at all, so setting it up is the obvious move; else the UI may want to ask first. */
      readonly empty: boolean;
    }
  | { readonly state: 'ready'; readonly dir: string; readonly buildkit: BuildkitLinkState };

/**
 * A folder is a Workspace when it has a `palettes/` or `builds/` folder, or a package.json that
 * depends on buildkit (what `initWorkspace` and `tuff-kit init` write).
 */
export async function probeFolder(dir: string): Promise<FolderState> {
  const abs = path.resolve(dir);
  const info = await stat(abs).catch((e: NodeJS.ErrnoException) => e);
  if (info instanceof Error) {
    return { state: 'missing', dir: abs, message: info.code === 'ENOENT' ? 'The folder does not exist' : info.message };
  }
  if (!info.isDirectory()) return { state: 'missing', dir: abs, message: 'This is a file, not a folder' };
  let names: string[];
  try {
    names = await readdir(abs);
  } catch (e) {
    return { state: 'missing', dir: abs, message: `The folder can't be read: ${(e as Error).message}` };
  }
  const isDir = async (name: string) => (await stat(path.join(abs, name)).catch(() => undefined))?.isDirectory() ?? false;
  const workspace =
    (names.includes(LAYOUT.palettes) && (await isDir(LAYOUT.palettes))) ||
    (names.includes(LAYOUT.builds) && (await isDir(LAYOUT.builds))) ||
    (names.includes(LAYOUT.packageJson) && (await dependsOnBuildkit(path.join(abs, LAYOUT.packageJson))));
  if (!workspace) return { state: 'not-a-workspace', dir: abs, empty: names.length === 0 };
  return { state: 'ready', dir: abs, buildkit: await buildkitLink(abs) };
}

/** Whether `<workspace>/node_modules/buildkit` leads to the buildkit package. */
export async function buildkitLink(workspaceDir: string): Promise<BuildkitLinkState> {
  const link = path.join(workspaceDir, 'node_modules', 'buildkit');
  const info = await lstat(link).catch(() => undefined);
  if (info === undefined) return { state: 'missing' };
  const target = info.isSymbolicLink() ? path.resolve(path.dirname(link), await readlink(link)) : link;
  try {
    const manifest = JSON.parse(await readFile(path.join(target, 'package.json'), 'utf8')) as { name?: unknown };
    if (manifest.name === 'buildkit') return { state: 'linked', target };
  } catch {
    // Dangling link or no package: broken.
  }
  return { state: 'broken', target };
}

/**
 * The folders of a Workspace and nothing else: what the app can do without a tuff-kit checkout
 * (a packaged app). `package.json` and the buildkit link are left to `tuff-kit init`, run from a
 * checkout, which the build skill asks for when a Run can't import buildkit.
 */
export async function createWorkspaceFolders(dir: string): Promise<void> {
  const root = path.resolve(dir);
  await mkdir(path.join(root, LAYOUT.palettes), { recursive: true });
  await mkdir(path.join(root, LAYOUT.builds), { recursive: true });
}

/** The command that links buildkit into a Workspace, run from the tuff-kit checkout. */
export function linkCommand(workspaceDir: string): string {
  const quoted = /^[\w@%+=:,./\\-]+$/.test(workspaceDir) ? workspaceDir : `"${workspaceDir.replace(/(["\\$`])/g, '\\$1')}"`;
  return `node buildkit/bin/tuff-kit.ts init ${quoted}`;
}

async function dependsOnBuildkit(file: string): Promise<boolean> {
  try {
    const pkg = JSON.parse(await readFile(file, 'utf8')) as { dependencies?: Record<string, unknown> };
    return typeof pkg.dependencies === 'object' && pkg.dependencies !== null && 'buildkit' in pkg.dependencies;
  } catch {
    return false;
  }
}
