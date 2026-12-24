import { lstat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { ipcMain, shell, type OpenDialogOptions } from 'electron';
import { LAYOUT } from '../core/workspace/names.ts';
import { readValidation, retestVersion } from '../node/validation.ts';
import { Channel, type WorkspaceVersionRef } from '../preload/api.ts';
import type { WorkspaceIpcContext } from './workspaceIpc.ts';

type PickFile = (options: OpenDialogOptions) => Promise<string[]>;

export function registerValidationHandler(context: Pick<WorkspaceIpcContext, 'window' | 'service'>, pick: PickFile): void {
  const { service } = context;
  const running = new Set<string>();

  async function version(ref: WorkspaceVersionRef): Promise<string> {
    if (!ref?.workspace || service.current !== ref.workspace) throw Error('The Workspace changed. Reopen the Build.');
    const found = await service.versionFile(ref.build, ref.number);
    if (!found.ok) throw Error(found.message);
    const builds = join(ref.workspace, LAYOUT.builds);
    const dir = dirname(found.file);
    if (dirname(dir) !== builds || !(await lstat(builds)).isDirectory() || !(await lstat(dir)).isDirectory() || !(await lstat(found.file)).isFile()) {
      throw Error('Validation requires a Version inside the Workspace without links.');
    }
    if (service.current !== ref.workspace) throw Error('The Workspace changed. Reopen the Build.');
    return found.file;
  }

  ipcMain.handle(Channel.validation, async (event, ref: WorkspaceVersionRef, action: unknown, started: unknown) => {
    const win = context.window();
    if (!win || win.isDestroyed() || event.senderFrame !== win.webContents.mainFrame) throw Error('Unknown validation window.');
    const file = await version(ref);
    const dir = dirname(file);
    if (action === 'read') return readValidation(dir, ref.number);
    if (action === 'open') {
      // Resolve the evidence again here. Never take a folder to open from the window.
      const { evidence } = await readValidation(dir, ref.number);
      if (!evidence || evidence.started !== started) throw Error('The evidence changed. Refresh validation.');
      const scratch = join(dir, LAYOUT.scratch);
      const simulations = join(scratch, 'simulations');
      if (dirname(evidence.path) !== simulations || !(await lstat(scratch)).isDirectory() ||
          !(await lstat(simulations)).isDirectory() || !(await lstat(evidence.path)).isDirectory()) {
        throw Error('Expected an evidence folder inside this Build.');
      }
      if (service.current !== ref.workspace) throw Error('The Workspace changed. Reopen the Build.');
      const error = await shell.openPath(evidence.path);
      if (error) throw Error(error);
      return;
    }
    if (action !== 'retest') throw Error('Unknown validation action.');
    if (running.has(file)) throw Error('This Version is already being tested.');
    running.add(file);
    try {
      const options: { jar?: string; profile?: string } = {};
      for (;;) {
        try {
          return await retestVersion(dir, ref.number, options);
        } catch (error) {
          const code = (error as NodeJS.ErrnoException)?.code;
          const key = code === 'NEED_JAR' ? 'jar' : code === 'NEED_PROFILE' ? 'profile' : undefined;
          if (!key || options[key]) throw error;
          const [path] = await pick(key === 'jar'
            ? { title: 'Choose the Minecraft server jar', properties: ['openFile'], filters: [{ name: 'Server jar', extensions: ['jar'] }] }
            : { title: 'Choose a simulation profile', properties: ['openFile'], defaultPath: join(dir, LAYOUT.scratch), filters: [{ name: 'Simulation profile', extensions: ['json'] }] });
          if (!path) return;
          await version(ref);
          options[key] = path;
        }
      }
    } finally {
      running.delete(file);
    }
  });
}
