/**
 * `tuff-kit init`: creates a Workspace (or brings one up to date) so build scripts in it can
 * `import … from 'buildkit'`.
 */

import { resolve } from 'node:path';
import { initWorkspace } from '../../../renderer/src/node/workspace/index.ts';
import type { Command, CommandIo } from '../command.ts';
import { UsageError } from '../command.ts';

/** The tuff-kit checkout this buildkit is in. */
export const CHECKOUT = resolve(import.meta.dirname, '..', '..', '..');

const USAGE = `usage: tuff-kit init <dir>

Creates a Workspace in <dir> (or brings an existing one up to date): palettes/, builds/, and a
package.json plus node_modules/buildkit link pointing at this checkout's buildkit, so that
\`node build.ts\` in any Build folder can \`import { openBuild } from 'buildkit'\`.
An existing package.json keeps its other fields.`;

export const initCommand: Command = {
  name: 'init',
  summary: 'Create a Workspace that build scripts can import buildkit from',
  usage: USAGE,
  async run(args: readonly string[], io: CommandIo): Promise<number> {
    if (args.length !== 1 || args[0]!.startsWith('-')) throw new UsageError(args.length === 0 ? 'name the folder for the Workspace' : `expected one folder, got ${args.join(' ')}`);
    const dir = resolve(io.cwd, args[0]!);
    await initWorkspace(dir, { checkout: CHECKOUT });
    io.stdout(`Workspace ready: ${dir}\n  palettes/  one <name>.yaml per Palette\n  builds/    one folder per Build, with its brief.md\n  buildkit → ${resolve(CHECKOUT, 'buildkit')}\n`);
    return 0;
  },
};
