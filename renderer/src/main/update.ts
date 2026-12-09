/**
 * Self-update from GitHub Releases of inquotes/tuff-kit (the feed electron-builder writes into
 * the package's app-update.yml). Checks once at start, downloads in the background and installs
 * when the app quits. The only thing the user sees is one system notification once an update is
 * ready. Offline, no releases yet, or no repository: one log line, nothing else.
 *
 * Inert unless packaged, and never in the screenshot harness. On Linux only an AppImage can update
 * itself (electron-updater replaces the file named by $APPIMAGE, so its folder must be writable).
 */

import { app, Notification } from 'electron';
import type { AppUpdater, Logger } from 'electron-updater';

export interface UpdateOptions {
  /** The screenshot harness is running: never touch the network or the install. */
  readonly headless: boolean;
}

/** Why the updater won't run here, or undefined when it should. */
export function updateSkipReason(
  options: UpdateOptions,
  env: { readonly isPackaged: boolean; readonly platform: NodeJS.Platform; readonly vars: NodeJS.ProcessEnv },
): string | undefined {
  if (!env.isPackaged) return 'not packaged';
  if (options.headless) return 'screenshot mode';
  if (env.vars['TUFFKIT_NO_UPDATE'] === '1') return 'TUFFKIT_NO_UPDATE=1';
  if (env.platform === 'linux' && env.vars['APPIMAGE'] === undefined) return 'not running as an AppImage';
  if (env.platform !== 'linux' && env.platform !== 'win32') return `no updates for ${env.platform}`;
  return undefined;
}

const log = (message: string): void => console.log(`[update] ${message}`);

/** electron-updater talks a lot and prints whole stacks; keep the first line, and report errors once (below). */
const quietLogger: Logger = {
  info: (message?: unknown) => log(firstLine(message)),
  warn: (message?: unknown) => log(firstLine(message)),
  error: () => {},
};

function firstLine(message: unknown): string {
  const text = message instanceof Error ? message.message : String(message);
  return text.split('\n', 1)[0] ?? '';
}

/** Starts the background check. Never throws and never blocks; call once the app is ready. */
export function startAutoUpdate(options: UpdateOptions): void {
  const skip = updateSkipReason(options, { isPackaged: app.isPackaged, platform: process.platform, vars: process.env });
  if (skip !== undefined) {
    if (app.isPackaged) log(`off (${skip})`);
    return;
  }
  let reported = false;
  const report = (error: unknown): void => {
    if (!reported) log(`no update (${firstLine(error)})`);
    reported = true;
  };
  void run(report).catch(report);
}

async function run(onError: (error: unknown) => void): Promise<void> {
  // Loaded only here, so development and screenshot runs never load the updater at all.
  const { default: electronUpdater } = await import('electron-updater');
  const updater: AppUpdater = electronUpdater.autoUpdater;
  updater.logger = quietLogger;
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.allowPrerelease = false;
  // Offline, no releases yet, no repository, a failed download: all land here (an unheard 'error' would throw).
  updater.on('error', onError);
  updater.on('update-downloaded', (info) => notifyReady(info.version));
  const result = await updater.checkForUpdates();
  // The background download's promise rejects on failure too, besides the 'error' event.
  result?.downloadPromise?.catch(onError);
}

function notifyReady(version: string): void {
  log(`version ${version} downloaded; it installs when the app quits`);
  if (!Notification.isSupported()) return;
  // Windows shows notifications only for an app with an AppUserModelID (the installer's shortcut uses the appId).
  if (process.platform === 'win32') app.setAppUserModelId('io.github.inquotes.tuffkit');
  new Notification({
    title: 'tuff-kit update ready',
    body: `Version ${version} will be installed when you quit tuff-kit.`,
    silent: true,
  }).show();
}
