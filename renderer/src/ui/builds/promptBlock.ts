/**
 * What the Copy prompt block of a Build shows, pure: whether to offer Revise / Fresh take, which
 * kind the next copy gives, the warning about revising without Feedback, and the "Watching for…"
 * hint after a copy.
 *
 * The hint is honest about what the app knows: it watches the Build folder, it can't see an agent
 * session. So it says which Version it is waiting for and since when; it only says a Run is busy
 * once that Version's file is actually being written; and it ends when that Version (or a later
 * one) arrives, when the Build is gone, or when the owner dismisses it.
 */

import type { PromptKind, WorkspaceBuild } from '../../preload/api.ts';
import { versionId } from '../../core/workspace/names.ts';

/** The owner's choice between the two ways on from a Version, for the next copy only. */
export type NextChoice = 'revise' | 'fresh';

/** A copy the app is waiting on. */
export interface Watching {
  /** The Version number the copied prompt's Run should hand back (the Build's next number then). */
  readonly number: number;
  readonly kind: PromptKind;
  /** When the prompt was copied, ms since 1970. */
  readonly since: number;
}

export interface PromptBlockView {
  /** Offer Revise / Fresh take (only once there is a Version). */
  readonly showChoice: boolean;
  /** The kind the Copy prompt button gives now. */
  readonly kind: PromptKind;
  /** Said under the button when revising has nothing new to act on. */
  readonly warning?: string;
  readonly watching?: {
    readonly text: string;
    readonly title: string;
    /** The awaited Version's file is being written right now. */
    readonly writing: boolean;
  };
}

/** The kind of prompt the next copy gives. */
export function nextKind(build: Pick<WorkspaceBuild, 'versions'>, choice: NextChoice): PromptKind {
  return build.versions.length === 0 ? 'start' : choice;
}

/** Whether a wait is over: its Version (or a later one) arrived, or the Build is gone. */
export function watchingEnded(watching: Watching, build: Pick<WorkspaceBuild, 'versions'> | undefined): boolean {
  if (build === undefined) return true;
  return build.versions.some((v) => v.number >= watching.number);
}

export interface PromptBlockInput {
  readonly build: Pick<WorkspaceBuild, 'name' | 'versions' | 'writing'>;
  readonly choice: NextChoice;
  /** Whether the latest Version has Feedback with something in it. */
  readonly latestHasFeedback: boolean;
  readonly watching: Watching | undefined;
  /** Why a Run can't use the Brief as it is (unreadable, its Palette gone), if it can't. */
  readonly briefIssue?: string | undefined;
  /** Formats a time for the hint (`14:02`, or with the day when not today). */
  readonly formatTime: (ms: number) => string;
}

export function promptBlockView(input: PromptBlockInput): PromptBlockView {
  const { build, choice } = input;
  const kind = nextKind(build, choice);
  const latest = build.versions.at(-1);
  const view: { -readonly [K in keyof PromptBlockView]: PromptBlockView[K] } = { showChoice: latest !== undefined, kind };
  if (input.briefIssue !== undefined) view.warning = `A Run can’t work from this Brief yet: ${input.briefIssue}.`;
  else if (kind === 'revise' && latest !== undefined && !input.latestHasFeedback) {
    view.warning = `No Feedback on ${label(latest.number)} yet, so a revising Run has nothing new to act on.`;
  }
  const w = input.watching;
  if (w !== undefined && !watchingEnded(w, build)) {
    const id = versionId(build.name, w.number);
    const writing = build.writing.includes(w.number);
    const how = w.kind === 'fresh' ? 'fresh-take prompt' : w.kind === 'start' ? 'start prompt' : 'revise prompt';
    view.watching = writing
      ? { text: `${id} is being written…`, title: `A Run is writing ${id}.litematic; it shows up here when the file is complete.`, writing: true }
      : {
          text: `Watching for ${id} · copied ${input.formatTime(w.since)}`,
          title:
            `You copied the ${how} at ${input.formatTime(w.since)}. The app watches the Build folder and shows ${id} when a Run hands it back. ` +
            'It can’t see agent sessions: if the line was never pasted into one, nothing will arrive.',
          writing: false,
        };
  }
  return view;
}

function label(n: number): string {
  return `v${String(n).padStart(3, '0')}`;
}
