import { describe, expect, it } from 'vitest';
import { nextKind, promptBlockView, watchingEnded, type PromptBlockInput } from './promptBlock.ts';

const v = (number: number) => ({ number, id: `cottage_v${String(number).padStart(3, '0')}`, schematic: '', modified: 0, hasNotes: false, hasFeedback: false });
const build = (numbers: number[], writing: number[] = []) => ({ name: 'cottage', versions: numbers.map(v), writing });
const input = (over: Partial<PromptBlockInput>): PromptBlockInput => ({
  build: build([1, 2]),
  choice: 'revise',
  latestHasFeedback: true,
  watching: undefined,
  formatTime: () => '14:02',
  ...over,
});

describe('promptBlockView', () => {
  it('starts a Build with no Version, without offering a choice', () => {
    const view = promptBlockView(input({ build: build([]), choice: 'fresh', latestHasFeedback: false }));
    expect(view).toEqual({ showChoice: false, kind: 'start' });
  });

  it('offers Revise / Fresh take once there is a Version', () => {
    expect(promptBlockView(input({})).showChoice).toBe(true);
    expect(promptBlockView(input({ choice: 'fresh' })).kind).toBe('fresh');
  });

  it('warns when revising with no Feedback on the latest Version, not for a fresh take', () => {
    expect(promptBlockView(input({ latestHasFeedback: false })).warning).toBe('No Feedback on v002 yet, so a revising Run has nothing new to act on.');
    expect(promptBlockView(input({ latestHasFeedback: false, choice: 'fresh' })).warning).toBeUndefined();
  });

  it('warns first that the Brief itself can’t be used', () => {
    expect(promptBlockView(input({ latestHasFeedback: false, briefIssue: 'brief.md can’t be read' })).warning).toBe('A Run can’t work from this Brief yet: brief.md can’t be read.');
  });

  it('says which Version it is watching for and since when, without claiming a Run', () => {
    const view = promptBlockView(input({ watching: { number: 3, kind: 'revise', since: 0 } }));
    expect(view.watching?.text).toBe('Watching for cottage_v003 · copied 14:02');
    expect(view.watching?.writing).toBe(false);
    expect(view.watching?.title).toMatch(/can’t see agent sessions/);
  });

  it('says the Version is being written once its file is', () => {
    const view = promptBlockView(input({ build: build([1, 2], [3]), watching: { number: 3, kind: 'revise', since: 0 } }));
    expect(view.watching).toMatchObject({ text: 'cottage_v003 is being written…', writing: true });
  });

  it('stops watching when the Version arrives', () => {
    expect(promptBlockView(input({ build: build([1, 2, 3]), watching: { number: 3, kind: 'revise', since: 0 } })).watching).toBeUndefined();
  });
});

describe('watchingEnded', () => {
  const w = { number: 3, kind: 'revise' as const, since: 0 };
  it('ends on that Version or a later one, or when the Build is gone', () => {
    expect(watchingEnded(w, build([1, 2]))).toBe(false);
    expect(watchingEnded(w, build([1, 2, 4]))).toBe(true);
    expect(watchingEnded(w, undefined)).toBe(true);
  });
});

describe('nextKind', () => {
  it('is start until there is a Version', () => {
    expect(nextKind(build([]), 'revise')).toBe('start');
    expect(nextKind(build([1]), 'revise')).toBe('revise');
  });
});
