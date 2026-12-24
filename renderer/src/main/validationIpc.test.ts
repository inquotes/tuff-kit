import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { ipcMain, shell, type BrowserWindow, type OpenDialogOptions } from 'electron';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VersionValidation } from '../core/validation.ts';
import { readValidation, retestVersion } from '../node/validation.ts';
import { Channel, type WorkspaceVersionRef } from '../preload/api.ts';
import { registerValidationHandler } from './validationIpc.ts';
import { WorkspaceService } from './workspaceService.ts';

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() }, shell: { openPath: vi.fn() } }));
vi.mock('../node/validation.ts', () => ({ readValidation: vi.fn(), retestVersion: vi.fn() }));

const pick = vi.fn<(options: OpenDialogOptions) => Promise<string[]>>();
const frame = {};
const win = { isDestroyed: () => false, webContents: { mainFrame: frame } } as BrowserWindow;
const result: VersionValidation = { status: 'untested', reasons: ['No evidence'] };
const missing = (code: string) => Object.assign(new Error(code), { code });
let service: WorkspaceService;
let ref: WorkspaceVersionRef;
let dir: string;

beforeEach(async () => {
  vi.resetAllMocks();
  const workspace = await mkdtemp(join(tmpdir(), 'validation-ipc-'));
  ref = { workspace, build: 'coop', number: 2 };
  dir = join(workspace, 'builds', ref.build);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'coop_v002.litematic'), gzipSync(Buffer.from([10, 0, 0, 0])));
  service = new WorkspaceService({ settingFile: join(workspace, 'settings.json'), checkout: undefined, targetVersion: '26.3', onChange() {} });
  await service.setDir(workspace);
  registerValidationHandler({ service, window: () => win }, pick);
});

afterEach(async () => {
  service.close();
  await rm(ref.workspace, { recursive: true, force: true });
});

function invoke(action: string, params = ref, started?: string, senderFrame = frame) {
  const [channel, handler] = vi.mocked(ipcMain.handle).mock.calls[0]!;
  expect(channel).toBe(Channel.validation);
  return handler({ senderFrame } as Electron.IpcMainInvokeEvent, params, action, started);
}

it('only accepts the main frame, active Workspace and a complete numbered Version', async () => {
  await expect(invoke('read', ref, undefined, {})).rejects.toThrow(/window/);
  await expect(invoke('read', { ...ref, workspace: 'other' })).rejects.toThrow(/Workspace/);
  await expect(invoke('read', { ...ref, build: '../coop' })).rejects.toThrow(/Build/);
  await expect(invoke('read', { ...ref, number: 1.5 })).rejects.toThrow(/number/);
  await expect(invoke('retest', { ...ref, number: 1 })).rejects.toThrow(/no Version/);
  await expect(invoke('delete')).rejects.toThrow(/action/);
  expect(readValidation).not.toHaveBeenCalled();
  expect(retestVersion).not.toHaveBeenCalled();
  vi.mocked(readValidation).mockResolvedValue(result);
  expect(await invoke('read')).toEqual(result);
  expect(readValidation).toHaveBeenCalledWith(dir, 2);
});

it('prompts only for missing files and retries with both selected paths', async () => {
  vi.mocked(retestVersion).mockRejectedValueOnce(missing('NEED_PROFILE')).mockRejectedValueOnce(missing('NEED_JAR')).mockResolvedValue(result);
  pick.mockResolvedValueOnce(['test.json']).mockResolvedValueOnce(['server.jar']);
  expect(await invoke('retest')).toEqual(result);
  expect(pick.mock.calls.map(([options]) => options.filters?.[0]?.extensions)).toEqual([['json'], ['jar']]);
  expect(retestVersion).toHaveBeenLastCalledWith(dir, 2, { profile: 'test.json', jar: 'server.jar' });
});

it('allows cancellation and another retest, without looping on invalid input', async () => {
  vi.mocked(retestVersion).mockRejectedValue(missing('NEED_JAR'));
  pick.mockResolvedValueOnce([]).mockResolvedValueOnce(['bad.jar']);
  expect(await invoke('retest')).toBeUndefined();
  await expect(invoke('retest')).rejects.toThrow('NEED_JAR');
  expect(pick).toHaveBeenCalledTimes(2);
  vi.mocked(retestVersion).mockRejectedValue(new Error('Java failed'));
  await expect(invoke('retest')).rejects.toThrow('Java failed');
  expect(pick).toHaveBeenCalledTimes(2);
});

it('guards against duplicate requests and a Workspace switch while the picker is open', async () => {
  vi.mocked(retestVersion).mockRejectedValue(missing('NEED_PROFILE'));
  pick.mockImplementation(async () => {
    await expect(invoke('retest')).rejects.toThrow(/already/);
    await service.setDir(dir);
    return ['test.json'];
  });
  await expect(invoke('retest')).rejects.toThrow(/Workspace changed/);
  expect(retestVersion).toHaveBeenCalledTimes(1);
});

it('opens only the evidence folder of the displayed trial', async () => {
  const path = join(dir, 'scratch', 'simulations', 'coop_v002-test');
  await mkdir(path, { recursive: true });
  const evidence = { path, started: '2026-01-01T00:00:00Z', world: '', limitations: [], measureTicks: 20, warmupTicks: 0, rates: [], profile: '{}' };
  vi.mocked(readValidation).mockResolvedValue({ ...result, evidence });
  await expect(invoke('open', ref, 'old')).rejects.toThrow(/changed/);
  vi.mocked(readValidation).mockResolvedValueOnce({ ...result, evidence: { ...evidence, path: ref.workspace } });
  await expect(invoke('open', ref, evidence.started)).rejects.toThrow(/folder/);
  expect(shell.openPath).not.toHaveBeenCalled();
  vi.mocked(shell.openPath).mockResolvedValue('');
  await invoke('open', ref, evidence.started);
  expect(shell.openPath).toHaveBeenCalledWith(path);
});
