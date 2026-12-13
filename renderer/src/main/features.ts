/**
 * IPC for the window's features beyond opening files: saved Views, saving images, the About box.
 * Everything from the window is checked here; the window never names a path to write.
 */

import { readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { app, dialog, ipcMain, type BrowserWindow } from 'electron';
import notices from '../../../THIRD_PARTY_NOTICES.md?raw';
import { Channel, type AppInfo, type GameFilesStatus, type SaveImageResult } from '../preload/api.ts';
import type { View } from '../scene/view.ts';
import { parseViewFile, serializeView } from '../scene/viewFile.ts';
import { TARGET_VERSION } from '../core/targetVersion.ts';
import { repositoryRoot, type ViewStore } from './views.ts';

export interface FeatureContext {
  readonly exportFolder: (source: string) => Promise<string | undefined>;
  readonly window: () => BrowserWindow | undefined;
  readonly views: ViewStore;
  readonly gameFiles: Promise<GameFilesStatus>;
  /** A path to use instead of showing the save dialog (dev harness only); undefined shows the dialog. */
  readonly takeDialogAnswer?: () => string | null | undefined;
}

/** Fallback for files outside the Workspace, before falling back to Pictures. */
let lastImageDir: string | undefined;

export function registerFeatureHandlers(context: FeatureContext): void {
  ipcMain.handle(Channel.listViews, () => context.views.list());

  ipcMain.handle(Channel.saveView, (_event, view: unknown, replace: unknown) => {
    const checked = checkView(view);
    if (checked === undefined) return { ok: false, reason: 'invalid', message: 'The window sent something that is not a View' };
    return context.views.save(checked, replace === true);
  });

  ipcMain.handle(Channel.renameView, (_event, file: unknown, name: unknown, replace: unknown) => {
    if (typeof file !== 'string' || typeof name !== 'string') return { ok: false, reason: 'invalid', message: 'Bad rename request' };
    return context.views.rename(file, name, replace === true);
  });

  ipcMain.handle(Channel.deleteView, (_event, file: unknown) => {
    if (typeof file !== 'string') return { ok: false, message: 'Bad delete request' };
    return context.views.remove(file);
  });

  ipcMain.handle(Channel.saveImage, async (_event, png: unknown, suggested: unknown, source: unknown): Promise<SaveImageResult> => {
    if (!(png instanceof Uint8Array) || png.length < 8) return { ok: false, canceled: false, message: 'The window sent an image that is not PNG bytes' };
    const name = safeFileName(typeof suggested === 'string' ? suggested : 'render.png');
    let path: string | undefined;
    const answer = context.takeDialogAnswer?.();
    if (answer !== undefined) path = answer ?? undefined;
    else {
      const folder = typeof source === 'string' ? await context.exportFolder(source).catch(() => undefined) : undefined;
      const win = context.window();
      const options = {
        title: 'Save image',
        defaultPath: join(folder ?? lastImageDir ?? app.getPath('pictures'), name),
        filters: [{ name: 'PNG image', extensions: ['png'] }],
        properties: ['showOverwriteConfirmation' as const],
      };
      const result = win === undefined ? await dialog.showSaveDialog(options) : await dialog.showSaveDialog(win, options);
      if (!result.canceled && result.filePath !== undefined && result.filePath !== '') path = result.filePath;
    }
    if (path === undefined) return { ok: false, canceled: true };
    if (extname(path).toLowerCase() !== '.png') path += '.png';
    try {
      await writeFile(path, png);
    } catch (error) {
      return { ok: false, canceled: false, message: `Could not write ${path}: ${error instanceof Error ? error.message : String(error)}` };
    }
    lastImageDir = join(path, '..');
    return { ok: true, path };
  });

  ipcMain.handle(Channel.appInfo, async (): Promise<AppInfo> => {
    const status = await context.gameFiles;
    return {
      name: 'tuff-kit',
      version: appVersion(),
      targetVersion: TARGET_VERSION,
      jar: status.ok ? status.jar : undefined,
      jarProblem: status.ok ? undefined : status.message,
      notices,
      viewsDir: context.views.dir,
    };
  });
}

/** The app's version: Electron reports its own when run from the repository, so read the package's there. */
function appVersion(): string {
  if (app.isPackaged) return app.getVersion();
  const root = repositoryRoot(import.meta.dirname);
  try {
    if (root !== undefined) return `${String((JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version?: unknown }).version)} (development)`;
  } catch {
    // Fall back below.
  }
  return app.getVersion();
}

/** A View from the window, checked by writing it out and reading it back. */
function checkView(value: unknown): View | undefined {
  try {
    const parsed = parseViewFile(serializeView(value as View), 'view');
    return parsed.ok ? { ...parsed.view, name: String((value as View).name ?? '') } : undefined;
  } catch {
    return undefined;
  }
}

function safeFileName(name: string): string {
  const cleaned = basename(name).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim() || 'render.png';
  return cleaned.toLowerCase().endsWith('.png') ? cleaned : `${cleaned}.png`;
}
