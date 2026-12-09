#!/usr/bin/env node
/**
 * The `tuff-kit` command line. Plain `node` runs it (no build step):
 *
 *   node /path/to/tuff-kit/buildkit/bin/tuff-kit.ts render cottage_v001.litematic --out scratch
 *
 * Subcommands live in ../src/cli.ts.
 */

import { main } from '../src/cli.ts';

process.exitCode = await main(process.argv.slice(2), {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  cwd: process.cwd(),
});
