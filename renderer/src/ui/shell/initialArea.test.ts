import { describe, expect, it } from 'vitest';
import type { WorkspaceStatus } from '../../preload/api.ts';
import { initialArea } from './initialArea.ts';
import { isAbsolutePath } from './settingsDialog.ts';

const ready: WorkspaceStatus = { state: 'ready', dir: '/ws', buildkit: { state: 'missing', fix: 'x' }, canLinkBuildkit: true };
const plain = { opensSchematic: false, scripted: false };

describe('initialArea', () => {
  it('starts in the Viewer when a Schematic is being opened or a harness drives the window', () => {
    expect(initialArea({ opensSchematic: true, scripted: false }, ready)).toBe('viewer');
    expect(initialArea({ opensSchematic: false, scripted: true }, ready)).toBe('viewer');
  });

  it('starts in Builds with a Workspace, the Viewer without one', () => {
    expect(initialArea(plain, ready)).toBe('builds');
    expect(initialArea(plain, { state: 'unset' })).toBe('viewer');
    expect(initialArea(plain, { state: 'missing', dir: '/ws', message: 'gone' })).toBe('viewer');
    expect(initialArea(plain, { state: 'not-a-workspace', dir: '/ws', empty: true, canLinkBuildkit: true })).toBe('viewer');
    expect(initialArea(plain, undefined)).toBe('viewer');
  });
});

describe('isAbsolutePath', () => {
  it('takes absolute paths only', () => {
    expect(isAbsolutePath('/home/me/ws')).toBe(true);
    expect(isAbsolutePath('C:\\Users\\me\\ws')).toBe(true);
    expect(isAbsolutePath('C:/Users/me')).toBe(true);
    expect(isAbsolutePath('\\\\server\\share')).toBe(true);
    expect(isAbsolutePath('ws')).toBe(false);
    expect(isAbsolutePath('~/ws')).toBe(false);
  });
});
