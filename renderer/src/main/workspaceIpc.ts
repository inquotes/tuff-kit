/**
 * IPC for the Workspace: connects src/main/workspaceService.ts to the window, plus the parts
 * that need Electron (native dialogs, the clipboard, sending change events).
 */

import { clipboard, dialog, ipcMain, shell, type BrowserWindow, type OpenDialogOptions } from 'electron';
import { StudioFiles } from './studio.ts';
import { registerValidationHandler } from './validationIpc.ts';
import { publication } from './publication.ts';
import { releaseCredit, releaseSettings } from './releaseSettings.ts';
import { Channel, type OpenVersionResult, type PromptResult, type WorkspaceChange, type WorkspaceStatus } from '../preload/api.ts';
import { PICTURE_TYPES } from '../node/workspace/builds.ts';
import type { FamilyCache } from './families.ts';
import type { WorkspaceService } from './workspaceService.ts';

export interface WorkspaceIpcContext {
  readonly clientJar?: string;
  readonly window: () => BrowserWindow | undefined;
  readonly service: WorkspaceService;
  readonly families: FamilyCache;
  /** The app's one way of opening a Schematic in the Viewer. */
  readonly openSchematic: (path: string) => Promise<void>;
  /** A path to use instead of showing a dialog (dev harness only); null cancels, undefined shows the dialog. */
  readonly takeDialogAnswer?: () => string | null | undefined;
}

/** Sends Workspace changes to the window, when there is one. */
export function sendWorkspaceChange(window: BrowserWindow | undefined, change: WorkspaceChange): void {
  if (window !== undefined && !window.isDestroyed()) window.webContents.send(Channel.workspaceChange, change);
}

export function registerWorkspaceHandlers(context: WorkspaceIpcContext): void {
  const { service } = context;
  const studio = new StudioFiles(service);
  ipcMain.handle(Channel.releaseSettings, (event,action) => {
    if (event.senderFrame !== context.window()?.webContents.mainFrame) throw Error('Unknown settings window.');
    return releaseSettings(action);
  });
  ipcMain.handle(Channel.releaseCredit, (event,value) => {
    if (event.senderFrame !== context.window()?.webContents.mainFrame) throw Error('Unknown settings window.');
    return releaseCredit(value);
  });
  ipcMain.handle(Channel.publication, (event, ref, action) => {
    if (event.senderFrame !== context.window()?.webContents.mainFrame) throw Error('Unknown Release window.');
    return publication(service, ref, action, pick, context.clientJar);
  });
  ipcMain.handle(Channel.studioLoad, (_, ref) => studio.load(ref));
  ipcMain.handle(Channel.studioSave, (_, ref, photo, replace) => studio.save(ref, photo, replace === true));
  ipcMain.handle(Channel.studioExport, (_, ref, output, png) => studio.export(ref, output, png));
  ipcMain.handle(Channel.studioOrbit, (_, ref, orbit, mp4) => studio.exportOrbit(ref, orbit, mp4));
  ipcMain.handle(Channel.studioFolder, async (_, ref) => {
    const error = await shell.openPath(await studio.exportFolder(ref));
    if (error) throw new Error(error);
  });

  /** Paths from the native open dialog, or the harness's scripted answer. */
  const pick = async (options: OpenDialogOptions): Promise<string[]> => {
    const answer = context.takeDialogAnswer?.();
    if (answer !== undefined) return answer === null ? [] : [answer];
    const win = context.window();
    const result = win === undefined ? await dialog.showOpenDialog(options) : await dialog.showOpenDialog(win, options);
    return result.canceled ? [] : result.filePaths;
  };

  registerValidationHandler(context, pick);
  ipcMain.handle(Channel.studioTerrain, (_, ref, action) => studio.terrain(ref, action, async kind => {
    const [path] = await pick(kind === 'world'
      ? { title: 'Choose a Java world or region folder', properties: ['openDirectory'] }
      : { title: 'Import landscape', properties: ['openFile'], filters: [{ name: 'Litematic', extensions: ['litematic'] }] });
    return path;
  }));
  ipcMain.handle(Channel.getWorkspace, () => service.status());

  ipcMain.handle(Channel.chooseWorkspace, async (): Promise<WorkspaceStatus | undefined> => {
    const current = service.current;
    const [dir] = await pick({
      title: 'Choose the Workspace folder',
      ...(current === undefined ? {} : { defaultPath: current }),
      properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
    });
    return dir === undefined ? undefined : service.setDir(dir);
  });

  ipcMain.handle(Channel.setWorkspace, (_event, dir: unknown) => service.setDir(dir as string));
  ipcMain.handle(Channel.setUpWorkspace, () => service.setUp());
  ipcMain.handle(Channel.readWorkspace, () => service.read());
  ipcMain.handle(Channel.listFamilies, () => context.families.get());

  ipcMain.handle(Channel.readPalette, (_event, name: unknown) => service.readPalette(name));
  ipcMain.handle(Channel.savePalette, (_event, palette: unknown, replace: unknown) => service.savePalette(palette as never, replace === true));

  ipcMain.handle(Channel.createBuild, (_event, brief: unknown) => service.createBuild(brief as never));
  ipcMain.handle(Channel.updateBrief, (_event, brief: unknown) => service.updateBrief(brief as never));
  ipcMain.handle(Channel.chooseReferencePictures, () =>
    pick({
      title: 'Add reference pictures',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Pictures', extensions: Object.keys(PICTURE_TYPES) }],
    }),
  );
  ipcMain.handle(Channel.readReference, (_event, build: unknown, reference: unknown) => service.readReference(build, reference));

  ipcMain.handle(Channel.readNotes, (_event, build: unknown, n: unknown) => service.readNotes(build, n));
  ipcMain.handle(Channel.readFeedback, (_event, build: unknown, n: unknown) => service.readFeedback(build, n));
  ipcMain.handle(Channel.writeFeedback, (_event, build: unknown, n: unknown, text: unknown) => service.writeFeedback(build, n, text));

  ipcMain.handle(Channel.openVersion, async (_event, build: unknown, n: unknown): Promise<OpenVersionResult> => {
    const found = await service.versionFile(build, n);
    if (!found.ok) return found;
    await context.openSchematic(found.file);
    return { ok: true };
  });

  ipcMain.handle(Channel.getPrompt, (_event, build: unknown, kind: unknown) => service.prompt(build, kind));
  ipcMain.handle(Channel.copyPrompt, async (_event, build: unknown, kind: unknown): Promise<PromptResult> => {
    const result = await service.prompt(build, kind);
    if (result.ok) clipboard.writeText(result.line);
    return result;
  });
}
