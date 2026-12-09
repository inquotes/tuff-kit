/**
 * The fixed line the app's Copy prompt button gives, to paste into an agent session
 * started in the tuff-kit checkout. All prompt craft lives in the build skill; this
 * only points the skill at a Build folder and says which way to go. The wording is
 * kept here, in one place, for whoever tunes it alongside the skill.
 */

/** start: the Build has no Version yet. revise: act on the latest Version's Feedback. fresh: a new take on the same Brief. */
export type PromptKind = 'start' | 'revise' | 'fresh';

const WORDING: Record<PromptKind, (dir: string) => string> = {
  start: (dir) => `Use the build skill to start the Build in \`${dir}\`.`,
  revise: (dir) => `Use the build skill to revise the Build in \`${dir}\`.`,
  fresh: (dir) => `Use the build skill for a fresh take on the Build in \`${dir}\`.`,
};

/** Which prompt Copy prompt gives by default: start until the Build has a Version, then revise. */
export function defaultPromptKind(hasVersion: boolean): Exclude<PromptKind, 'fresh'> {
  return hasVersion ? 'revise' : 'start';
}

/**
 * The prompt line for a Build folder, given by its absolute path, e.g.
 * "Use the build skill to start the Build in `/home/me/workspace/builds/cottage/`."
 * A fresh take on a Build with no Version yet is just a start.
 */
export function buildPrompt(buildDir: string, hasVersion: boolean, options: { fresh?: boolean } = {}): string {
  const kind = options.fresh && hasVersion ? 'fresh' : defaultPromptKind(hasVersion);
  return promptLine(buildDir, kind);
}

/** The line of one kind for a Build folder's absolute path. */
export function promptLine(buildDir: string, kind: PromptKind): string {
  const windows = /^[A-Za-z]:[\\/]/.test(buildDir) || buildDir.startsWith('\\\\');
  if (!windows && !buildDir.startsWith('/')) throw new Error(`The prompt needs the Build folder's absolute path, not "${buildDir}"`);
  if (buildDir.includes('`') || /[\r\n]/.test(buildDir)) throw new Error(`The Build folder's path can't go in a prompt line: ${JSON.stringify(buildDir)}`);
  const sep = windows ? '\\' : '/';
  const dir = /[\\/]$/.test(buildDir) ? buildDir : buildDir + sep;
  return WORDING[kind](dir);
}
