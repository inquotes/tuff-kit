import { describe, expect, it } from 'vitest';
import type { TextRead, WorkspaceWriteResult } from '../../preload/api.ts';
import { FeedbackSession, type Timers } from './feedbackSession.ts';

/** Timers that only fire when told to. */
function manualTimers(): Timers & { fire(): void; pending(): number } {
  const waiting = new Map<number, () => void>();
  let next = 1;
  return {
    set: (callback) => {
      const id = next++;
      waiting.set(id, callback);
      return id;
    },
    clear: (handle) => void waiting.delete(handle as number),
    fire: () => {
      const callbacks = [...waiting.values()];
      waiting.clear();
      for (const c of callbacks) c();
    },
    pending: () => waiting.size,
  };
}

/** A fake Feedback file: `text` undefined means it doesn't exist. */
function fakeFile(initial: string | undefined) {
  const file = {
    text: initial,
    writes: [] as string[],
    failWith: undefined as string | undefined,
    readFails: undefined as string | undefined,
    /** When set, writes wait for `release()`. */
    hold: false,
    held: [] as (() => void)[],
    release() {
      for (const r of file.held.splice(0)) r();
    },
    io: {
      read: async (): Promise<TextRead> => (file.readFails === undefined ? { ok: true, text: file.text } : { ok: false, message: file.readFails }),
      write: async (text: string): Promise<WorkspaceWriteResult> => {
        if (file.hold) await new Promise<void>((r) => file.held.push(r));
        if (file.failWith !== undefined) return { ok: false, message: file.failWith };
        file.text = text;
        file.writes.push(text);
        return { ok: true, file: '/ws/builds/cottage/cottage_v002.feedback.md' };
      },
    },
  };
  return file;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

async function loaded(initial: string | undefined) {
  const file = fakeFile(initial);
  const timers = manualTimers();
  const session = new FeedbackSession(file.io, { timers, debounceMs: 600, retryMs: [1000] });
  await session.load();
  return { file, timers, session };
}

describe('FeedbackSession', () => {
  it('loads the file, or empty text when there is none', async () => {
    expect((await loaded('Roof too flat.')).session.text).toBe('Roof too flat.');
    const { session } = await loaded(undefined);
    expect(session.text).toBe('');
    expect(session.state).toBe('saved');
    expect(session.unsaved).toBe(false);
  });

  it('saves after the pause, not on every keystroke', async () => {
    const { file, timers, session } = await loaded(undefined);
    session.input('R');
    session.input('Ro');
    session.input('Roof');
    expect(session.state).toBe('pending');
    expect(session.unsaved).toBe(true);
    expect(file.writes).toEqual([]);
    timers.fire();
    await tick();
    expect(file.writes).toEqual(['Roof']);
    expect(session.state).toBe('saved');
    expect(session.unsaved).toBe(false);
  });

  it('flush saves at once and resolves true when the file holds the text', async () => {
    const { file, timers, session } = await loaded('a');
    session.input('ab');
    expect(await session.flush()).toBe(true);
    expect(file.text).toBe('ab');
    expect(timers.pending()).toBe(0);
  });

  it('never makes an empty file where there is none', async () => {
    const { file, session } = await loaded(undefined);
    session.input('x');
    session.input('');
    expect(await session.flush()).toBe(true);
    expect(file.writes).toEqual([]);
  });

  it('does write empty text over an existing file (the owner cleared it)', async () => {
    const { file, session } = await loaded('old');
    session.input('');
    await session.flush();
    expect(file.text).toBe('');
  });

  it('saves text typed during a write after it', async () => {
    const { file, timers, session } = await loaded(undefined);
    file.hold = true;
    session.input('one');
    timers.fire();
    await tick();
    expect(session.state).toBe('saving');
    session.input('one two');
    file.hold = false;
    file.release();
    await tick();
    await tick();
    // The write in flight finished; the newer text waits for the pause.
    expect(file.writes).toEqual(['one']);
    expect(session.state).toBe('pending');
    expect(session.unsaved).toBe(true);
    timers.fire();
    await tick();
    await tick();
    expect(file.writes).toEqual(['one', 'one two']);
    expect(session.unsaved).toBe(false);
  });

  it('flush during a write waits for it and saves what was typed since', async () => {
    const { file, session } = await loaded(undefined);
    file.hold = true;
    session.input('one');
    const first = session.flush();
    await tick();
    session.input('one two');
    file.hold = false;
    const second = session.flush();
    file.release();
    expect(await second).toBe(true);
    await first;
    expect(file.text).toBe('one two');
  });

  it('keeps the text when a write fails, says why, and tries again', async () => {
    const { file, timers, session } = await loaded(undefined);
    file.failWith = 'disk full';
    session.input('Chimney missing');
    expect(await session.flush()).toBe(false);
    expect(session.state).toBe('failed');
    expect(session.message).toBe('disk full');
    expect(session.text).toBe('Chimney missing');
    expect(session.unsaved).toBe(true);
    expect(timers.pending()).toBe(1);
    file.failWith = undefined;
    timers.fire();
    await tick();
    expect(file.text).toBe('Chimney missing');
    expect(session.state).toBe('saved');
    expect(session.message).toBeUndefined();
  });

  it('ignores an outside event that only echoes its own write', async () => {
    const { session } = await loaded('a');
    session.input('ab');
    await session.flush();
    const revision = session.revision;
    await session.outsideChange();
    expect(session.text).toBe('ab');
    expect(session.revision).toBe(revision);
    expect(session.state).toBe('saved');
  });

  it('takes an outside change when nothing is unsaved', async () => {
    const { file, session } = await loaded('mine');
    file.text = 'edited in vim';
    const revision = session.revision;
    await session.outsideChange();
    expect(session.text).toBe('edited in vim');
    expect(session.revision).toBe(revision + 1);
    expect(session.state).toBe('saved');
  });

  it('does not overwrite unsaved text with an outside change, nor the file with it, until told', async () => {
    const { file, timers, session } = await loaded('v1');
    session.input('v1 and more');
    file.text = 'outside';
    await session.outsideChange();
    expect(session.state).toBe('conflict');
    expect(session.text).toBe('v1 and more');
    expect(session.theirs).toBe('outside');
    expect(timers.pending()).toBe(0);
    // Typing and flushing in a conflict write nothing.
    session.input('v1 and more!');
    expect(await session.flush()).toBe(false);
    expect(file.text).toBe('outside');
    await session.resolve('mine');
    expect(file.text).toBe('v1 and more!');
    expect(session.state).toBe('saved');
  });

  it('a conflict resolved the other way takes the file and writes nothing', async () => {
    const { file, session } = await loaded('v1');
    session.input('typed');
    file.text = 'outside';
    await session.outsideChange();
    await session.resolve('theirs');
    expect(session.text).toBe('outside');
    expect(session.unsaved).toBe(false);
    expect(file.writes).toEqual([]);
  });

  it('a file removed outside empties a clean box', async () => {
    const { file, session } = await loaded('gone soon');
    file.text = undefined;
    await session.outsideChange();
    expect(session.text).toBe('');
    expect(session.state).toBe('saved');
  });

  it('an unreadable file is never written', async () => {
    const file = fakeFile('x');
    file.readFails = 'permission denied';
    const timers = manualTimers();
    const session = new FeedbackSession(file.io, { timers });
    await session.load();
    expect(session.state).toBe('unreadable');
    session.input('y');
    expect(await session.flush()).toBe(false);
    expect(file.writes).toEqual([]);
  });

  it('writes nothing after dispose', async () => {
    const { file, timers, session } = await loaded(undefined);
    session.input('x');
    session.dispose();
    timers.fire();
    await tick();
    expect(file.writes).toEqual([]);
  });

  it('busy while waiting to save or saving', async () => {
    const { session } = await loaded(undefined);
    expect(session.busy).toBe(false);
    session.input('x');
    expect(session.busy).toBe(true);
    await session.flush();
    expect(session.busy).toBe(false);
  });
});
