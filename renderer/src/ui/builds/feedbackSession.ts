/**
 * The Feedback on one Version, as the box that edits it sees it: the owner's text, what is on disk,
 * and whether the two agree. Pure (no DOM): the file is reached through `FeedbackIo`, time through
 * `Timers`, so tests can drive every path.
 *
 * Rules it keeps:
 * - Typing saves by itself after a pause (`debounceMs`); `flush` saves now and says whether the
 *   file then holds the owner's text.
 * - One write at a time; text typed during a write is saved after it.
 * - A failed write keeps the text, says why, and is tried again (`retryMs`), on the next keystroke,
 *   or on `flush`.
 * - A change to the file from outside (`outsideChange`) is read: when it only echoes what is known,
 *   nothing happens; when the owner has nothing unsaved, the box takes the file's text; when they
 *   do, nothing is overwritten either way until they choose (`resolve`).
 * - An empty box never creates a file that isn't there.
 */

import type { TextRead, WorkspaceWriteResult } from '../../preload/api.ts';

export interface FeedbackIo {
  read(): Promise<TextRead>;
  write(text: string): Promise<WorkspaceWriteResult>;
}

export interface Timers {
  set(callback: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export const browserTimers: Timers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export type FeedbackState =
  /** Reading the file; the box waits. */
  | 'loading'
  /** The file couldn't be read; nothing is written until it can (`load` again). */
  | 'unreadable'
  /** The file holds the box's text. */
  | 'saved'
  /** Typed, waiting for the pause before saving. */
  | 'pending'
  | 'saving'
  /** The last write failed; `message` says why. Tried again later. */
  | 'failed'
  /** The file changed outside while the owner had unsaved text; `theirs` is the file's text. */
  | 'conflict';

export interface FeedbackOptions {
  readonly debounceMs?: number;
  /** Waits before each retry of a failed write; the last one repeats. */
  readonly retryMs?: readonly number[];
  readonly timers?: Timers;
  readonly now?: () => number;
  /** Called after any change of state or text. */
  readonly onChange?: () => void;
}

export const DEFAULT_DEBOUNCE_MS = 600;
export const DEFAULT_RETRY_MS: readonly number[] = [2000, 5000, 15000, 30000];

export class FeedbackSession {
  private currentState: FeedbackState = 'loading';
  private local = '';
  /** What the file holds, as far as is known ('' when it doesn't exist). */
  private disk = '';
  private exists = false;
  private failure: string | undefined;
  private conflictText: string | undefined;
  private lastSaved: number | undefined;
  private timer: unknown;
  private timerKind: 'debounce' | 'retry' | undefined;
  private failures = 0;
  private writing: Promise<void> | undefined;
  private reading: Promise<void> | undefined;
  private disposed = false;
  /** Goes up whenever the text changes other than by `input` (the box must show it). */
  private textRevision = 0;
  private readonly debounceMs: number;
  private readonly retryMs: readonly number[];
  private readonly timers: Timers;
  private readonly now: () => number;
  private readonly onChange: () => void;

  constructor(
    private readonly io: FeedbackIo,
    options: FeedbackOptions = {},
  ) {
    this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.retryMs = options.retryMs ?? DEFAULT_RETRY_MS;
    this.timers = options.timers ?? browserTimers;
    this.now = options.now ?? Date.now;
    this.onChange = options.onChange ?? (() => undefined);
  }

  // --- What is known ---------------------------------------------------------------------------

  get state(): FeedbackState {
    return this.currentState;
  }

  /** The owner's text (what the box shows). */
  get text(): string {
    return this.local;
  }

  /** The file's text in a conflict. */
  get theirs(): string | undefined {
    return this.conflictText;
  }

  /** Why the last read or write failed. */
  get message(): string | undefined {
    return this.failure;
  }

  /** When the last write succeeded (ms since 1970). */
  get savedAt(): number | undefined {
    return this.lastSaved;
  }

  get revision(): number {
    return this.textRevision;
  }

  /** The owner has text the file doesn't hold yet (or may not). */
  get unsaved(): boolean {
    if (this.currentState === 'loading' || this.currentState === 'unreadable') return false;
    return this.local !== this.disk || this.writing !== undefined || this.currentState === 'conflict';
  }

  /** A read or write is in flight or about to start (a failed write waiting to be retried isn't). */
  get busy(): boolean {
    return this.reading !== undefined || this.writing !== undefined || this.timerKind === 'debounce' || this.currentState === 'loading';
  }

  /** The file holds text other than whitespace (as far as is known), or the box does. */
  get written(): boolean {
    return this.local.trim() !== '';
  }

  // --- Actions ---------------------------------------------------------------------------------

  /** Reads the file (first load, or again after `unreadable`). */
  load(): Promise<void> {
    if (this.reading !== undefined) return this.reading;
    this.reading = this.doLoad().finally(() => {
      this.reading = undefined;
      this.changed();
    });
    this.changed();
    return this.reading;
  }

  /** The owner typed: the box now holds `text`. */
  input(text: string): void {
    if (this.disposed || this.currentState === 'loading' || this.currentState === 'unreadable') return;
    if (text === this.local) return;
    this.local = text;
    if (this.currentState === 'conflict') {
      this.changed();
      return;
    }
    if (this.writing === undefined) {
      this.currentState = this.local === this.disk ? 'saved' : 'pending';
    }
    this.failures = 0;
    this.schedule('debounce', this.debounceMs);
    this.changed();
  }

  /** Saves now. Resolves true when the file then holds the box's text. */
  async flush(): Promise<boolean> {
    if (this.disposed) return !this.unsaved;
    this.clearTimer();
    if (this.reading !== undefined) await this.reading;
    for (let i = 0; i < 20; i++) {
      if (this.currentState === 'conflict' || this.currentState === 'unreadable' || this.currentState === 'loading') return false;
      if (this.writing !== undefined) {
        await this.writing;
        continue;
      }
      if (!this.needsWrite()) {
        this.clearTimer();
        if (this.currentState !== 'failed') this.currentState = 'saved';
        this.changed();
        return true;
      }
      await this.save();
      if (this.currentState === 'failed') return false;
    }
    return !this.unsaved;
  }

  /** The file changed outside the app (or may have): read it and reconcile. */
  outsideChange(): Promise<void> {
    if (this.disposed || this.currentState === 'loading' || this.currentState === 'unreadable') return this.reading ?? Promise.resolve();
    const run = async (): Promise<void> => {
      if (this.writing !== undefined) await this.writing;
      const read = await this.io.read().catch((error: unknown): TextRead => ({ ok: false, message: messageOf(error) }));
      if (!read.ok || this.disposed) return;
      const theirs = read.text ?? '';
      const exists = read.text !== undefined;
      if (theirs === this.disk && exists === this.exists) return;
      if (this.currentState === 'conflict') {
        // Still undecided: show the newest outside text.
        this.conflictText = theirs;
        this.disk = theirs;
        this.exists = exists;
        return;
      }
      if (this.local === this.disk && this.writing === undefined) {
        this.disk = theirs;
        this.exists = exists;
        this.local = theirs;
        this.textRevision++;
        this.clearTimer();
        this.currentState = 'saved';
        this.failure = undefined;
        return;
      }
      this.disk = theirs;
      this.exists = exists;
      this.conflictText = theirs;
      this.clearTimer();
      this.currentState = 'conflict';
    };
    const previous = this.reading;
    this.reading = (previous ?? Promise.resolve())
      .then(run)
      .finally(() => {
        this.reading = undefined;
        this.changed();
      });
    this.changed();
    return this.reading;
  }

  /** Ends a conflict: `mine` writes the box's text over the file; `theirs` takes the file's text. */
  async resolve(choice: 'mine' | 'theirs'): Promise<void> {
    if (this.currentState !== 'conflict') return;
    const theirs = this.conflictText ?? '';
    this.conflictText = undefined;
    if (choice === 'theirs') {
      this.local = theirs;
      this.textRevision++;
      this.currentState = 'saved';
      this.changed();
      return;
    }
    this.currentState = this.local === this.disk ? 'saved' : 'pending';
    this.changed();
    await this.flush();
  }

  /** Stops timers; nothing is written after this. */
  dispose(): void {
    this.disposed = true;
    this.clearTimer();
  }

  // --- Internals -------------------------------------------------------------------------------

  private async doLoad(): Promise<void> {
    this.currentState = 'loading';
    const read = await this.io.read().catch((error: unknown): TextRead => ({ ok: false, message: messageOf(error) }));
    if (this.disposed) return;
    if (!read.ok) {
      this.currentState = 'unreadable';
      this.failure = read.message;
      return;
    }
    this.failure = undefined;
    this.disk = read.text ?? '';
    this.exists = read.text !== undefined;
    this.local = this.disk;
    this.textRevision++;
    this.currentState = 'saved';
  }

  private needsWrite(): boolean {
    if (this.local === this.disk) return false;
    // Never make an empty file where there is none.
    return !(this.local === '' && !this.exists);
  }

  private schedule(kind: 'debounce' | 'retry', ms: number): void {
    this.clearTimer();
    this.timerKind = kind;
    this.timer = this.timers.set(() => {
      this.timer = undefined;
      this.timerKind = undefined;
      void this.save();
    }, ms);
  }

  private clearTimer(): void {
    if (this.timer !== undefined) this.timers.clear(this.timer);
    this.timer = undefined;
    this.timerKind = undefined;
  }

  private async save(): Promise<void> {
    if (this.disposed || this.currentState === 'conflict' || this.currentState === 'unreadable' || this.currentState === 'loading') return;
    if (this.writing !== undefined) {
      await this.writing;
      return;
    }
    if (!this.needsWrite()) {
      if (this.local === this.disk || (this.local === '' && !this.exists)) {
        this.currentState = 'saved';
        this.changed();
      }
      return;
    }
    const text = this.local;
    this.currentState = 'saving';
    this.writing = (async () => {
      const result = await this.io.write(text).catch((error: unknown): WorkspaceWriteResult => ({ ok: false, message: messageOf(error) }));
      if (result.ok) {
        this.disk = text;
        this.exists = true;
        this.failure = undefined;
        this.failures = 0;
        this.lastSaved = this.now();
      } else {
        this.failure = result.message;
        this.failures++;
      }
    })();
    this.changed();
    try {
      await this.writing;
    } finally {
      this.writing = undefined;
    }
    if (this.disposed) return;
    // An outside change may have been read meanwhile.
    const state = this.currentState as FeedbackState;
    if (state === 'conflict') {
      this.changed();
      return;
    }
    if (this.failure !== undefined && this.local !== this.disk) {
      this.currentState = 'failed';
      const wait = this.retryMs[Math.min(this.failures - 1, this.retryMs.length - 1)] ?? 5000;
      this.schedule('retry', wait);
    } else if (this.local !== this.disk) {
      // Typed during the write: save that too, after the usual pause.
      this.currentState = 'pending';
      if (this.timerKind === undefined) this.schedule('debounce', this.debounceMs);
    } else {
      this.currentState = 'saved';
    }
    this.changed();
  }

  private changed(): void {
    if (!this.disposed) this.onChange();
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
