/**
 * The `tuff-kit` command: a table of subcommands. To add one, write a `Command` in `commands/` and
 * add it to `COMMANDS`.
 */

import { join } from 'node:path';
import type { Command, CommandIo } from './command.ts';
import { UsageError } from './command.ts';
import { catalogCommand } from './commands/catalog.ts';
import { CHECKOUT, initCommand } from './commands/init.ts';
import { makeVersionCommand } from './commands/makeVersion.ts';
import { renderCommand } from './commands/render.ts';
import { simulationCommand } from './commands/simulate.ts';

export { UsageError, type Command, type CommandIo } from './command.ts';

const simulateCommand = simulationCommand(join(CHECKOUT, 'buildkit/gametest/Simulation.java'), CHECKOUT);
export const COMMANDS: readonly Command[] = [renderCommand, catalogCommand, makeVersionCommand, initCommand, simulateCommand];

export function helpText(commands: readonly Command[] = COMMANDS): string {
  const width = Math.max(...commands.map((c) => c.name.length));
  return [
    'usage: tuff-kit <command> [arguments]',
    '',
    'Commands:',
    ...commands.map((c) => `  ${c.name.padEnd(width)}  ${c.summary}`),
    '',
    "Run `tuff-kit <command> --help` for a command's usage.",
    '',
  ].join('\n');
}

/** Runs `tuff-kit <args>` and returns the exit code. */
export async function main(args: readonly string[], io: CommandIo, commands: readonly Command[] = COMMANDS): Promise<number> {
  const [name, ...rest] = args;
  if (name === undefined || name === 'help' || name === '--help' || name === '-h') {
    const asked = name === 'help' ? commands.find((c) => c.name === rest[0]) : undefined;
    (name === undefined ? io.stderr : io.stdout)(asked === undefined ? helpText(commands) : `${asked.usage}\n`);
    return name === undefined ? 2 : 0;
  }
  const command = commands.find((c) => c.name === name);
  if (command === undefined) {
    io.stderr(`tuff-kit: unknown command "${name}"\n\n${helpText(commands)}`);
    return 2;
  }
  if (rest.includes('--help') || rest.includes('-h')) {
    io.stdout(`${command.usage}\n`);
    return 0;
  }
  try {
    return await command.run(rest, io);
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`tuff-kit ${command.name}: ${error.message}\n\n${command.usage}\n`);
      return 2;
    }
    io.stderr(`tuff-kit ${command.name}: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}
