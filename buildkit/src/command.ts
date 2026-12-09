/** What every `tuff-kit` subcommand is (the table of them is in cli.ts). */

/** Where a command writes; injected so commands can be tested without a process. */
export interface CommandIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  /** The working directory relative paths resolve against. */
  readonly cwd: string;
}

export interface Command {
  readonly name: string;
  /** One line for `tuff-kit help`. */
  readonly summary: string;
  /** The full usage text, starting with `usage: tuff-kit <name> …`. */
  readonly usage: string;
  /** Returns the exit code. Throw `UsageError` for a bad command line. */
  run(args: readonly string[], io: CommandIo): Promise<number>;
}

/** A bad command line: the message is printed with the command's usage, exit code 2. */
export class UsageError extends Error {
  override name = 'UsageError';
}
