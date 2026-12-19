import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, Menu } from 'electron';
import { Channel, type LaunchInfo, type StartupInfo } from '../preload/api.ts';
import { CliError, parseLaunchArgs, userArgs, type LaunchArgs } from './cli.ts';
import { findGameFiles, registerGameFilesScheme, serveGameFiles } from './gameFiles.ts';
import { readSchematic } from './openSchematic.ts';
import { ShotSession } from './shot.ts';
import { studioLaunch } from './studioLaunch.ts';
import { terrainCache } from './terrainCache.ts';
import { TARGET_VERSION } from '../core/targetVersion.ts';
import { startAutoUpdate } from './update.ts';
import { cacheDir } from '../node/gamefiles/index.ts';
import { createShotProfile } from '../node/shotProfile.ts';
import { SkinStore } from '../node/skins/index.ts';
import { registerFeatureHandlers } from './features.ts';
import { UiScriptSession } from './uiScript.ts';
import { repositoryRoot, resolveViewFolders, ViewStore } from './views.ts';
import { FamilyCache, loadAppCatalog } from './families.ts';
import { registerWorkspaceHandlers, sendWorkspaceChange } from './workspaceIpc.ts';
import { WorkspaceService } from './workspaceService.ts';
import { StudioFiles } from './studio.ts';
import { renderCommand, ThumbnailMaker } from './thumbnails.ts';

/** What a second launch hands to the running instance. */
interface SecondLaunch {
  readonly args: string[];
  readonly cwd: string;
}

function parseOrReport(args: readonly string[], cwd: string): LaunchArgs | undefined {
  if (args[0] === '--studio') {
    try { return studioLaunch(args, cwd); }
    catch (e) { console.error('Studio export failed', e instanceof Error ? e.message : e); return undefined; }
  }
  try {
    return parseLaunchArgs(args, cwd);
  } catch (error) {
    if (!(error instanceof CliError)) throw error;
    console.error(`tuff-kit: ${error.message}`);
    return undefined;
  }
}

const launchArgsRaw = userArgs(process.argv, process.defaultApp === true);
const launch = parseOrReport(launchArgsRaw, process.cwd());
const shotMode = launchArgsRaw.some((a) => /^--(shot|render|studio)(=|$)/.test(a));

// A bad command line is fatal only for the harness; a person still gets the window.
if (launch === undefined && (shotMode || launchArgsRaw.some((a) => a.startsWith('--ui-script')))) process.exit(2);

const shot = launch?.shot === undefined ? undefined : new ShotSession(launch.shot);
// Dev harness: a script drives the hidden window (`pnpm ui-shot`).
const uiScript = launch?.uiScript === undefined ? undefined : new UiScriptSession(launch.uiScript, (path) => openSchematic(path));

if (shot !== undefined || uiScript !== undefined) {
  // A throwaway profile, so harness runs neither touch nor collide with the user's.
  const supplied = process.env['TUFFKIT_SHOT_PROFILE'];
  delete process.env['TUFFKIT_SHOT_PROFILE'];
  const profile = supplied ?? createShotProfile();
  app.setPath('userData', profile);
  // Direct invocations without a launcher can only make a best-effort cleanup on quit.
  if (supplied === undefined) {
    app.once('quit', () => {
      try {
        rmSync(profile, { recursive: true, force: true });
      } catch (error) {
        console.warn('Could not remove temporary screenshot profile', error);
      }
    });
  }
  // `pnpm ui-shot --workspace <dir>`: the harness starts with that Workspace (in its throwaway profile only).
  const harnessWorkspace = uiScript?.args.workspace;
  if (harnessWorkspace !== undefined) writeFileSync(join(profile, 'workspace.json'), `${JSON.stringify({ workspace: harnessWorkspace })}\n`);
} else {
  const handOff: SecondLaunch = { args: launchArgsRaw, cwd: process.cwd() };
  // The running instance gets our arguments through 'second-instance'.
  if (!app.requestSingleInstanceLock(handOff)) process.exit(0);
}

registerGameFilesScheme();

let window: BrowserWindow | undefined;
let windowReady = false;
const pendingOpens: string[] = launch?.schematicPath === undefined ? [] : [launch.schematicPath];

const gameFiles = findGameFiles(launch?.clientJarPath, (received, total) => {
  window?.webContents.send(Channel.gameFilesProgress, received, total);
});

async function openSchematic(path: string): Promise<void> {
  if (window === undefined || !windowReady) {
    pendingOpens.push(path);
    return;
  }
  const read = await readSchematic(path);
  const version = read.ok ? workspace.versionOfPath(path) : undefined;
  const opened = version === undefined ? read : { ...read, version };
  window.webContents.send(Channel.openSchematic, opened);
  if (!opened.ok) shot?.fail(`Could not open ${path}: ${opened.message}`);
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: uiScript?.args.width ?? 1280,
    height: uiScript?.args.height ?? 800,
    useContentSize: uiScript !== undefined,
    minWidth: 640,
    minHeight: 400,
    show: false,
    title: 'tuff-kit',
    backgroundColor: '#15171b',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // A hidden harness window must keep running timers and rendering.
      backgroundThrottling: shot === undefined && uiScript === undefined,
    },
  });

  if (shot === undefined && uiScript === undefined) win.once('ready-to-show', () => win.show());
  else shot?.watch(win.webContents);
  uiScript?.watch(win);

  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  if (!app.isPackaged) {
    win.webContents.on('before-input-event', (_event, input) => {
      if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools();
    });
  }

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl !== undefined && !app.isPackaged) void win.loadURL(devUrl);
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
  return win;
}

ipcMain.handle(Channel.terrainCache, (_, id, entry) => terrainCache(join(cacheDir(TARGET_VERSION), 'scenery'), id, entry));
ipcMain.handle(Channel.ready, async (): Promise<StartupInfo> => {
  windowReady = true;
  const info: StartupInfo = {
    targetVersion: TARGET_VERSION,
    gameFiles: await gameFiles,
    shot: shot?.request ?? null,
    harness: uiScript !== undefined,
  };
  for (const path of pendingOpens.splice(0)) void openSchematic(path);
  return info;
});

ipcMain.handle(
  Channel.launchInfo,
  (): LaunchInfo => ({ opensSchematic: launch?.schematicPath !== undefined, scripted: shot !== undefined || uiScript !== undefined }),
);

ipcMain.handle(Channel.showOpenDialog, async () => {
  if (window === undefined) return;
  const result = await dialog.showOpenDialog(window, {
    title: 'Open Schematic',
    properties: ['openFile'],
    filters: [
      { name: 'Litematica Schematic', extensions: ['litematic'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  const path = result.filePaths[0];
  if (!result.canceled && path !== undefined) await openSchematic(path);
});

ipcMain.handle(Channel.openPath, (_event, path: unknown) => {
  if (typeof path === 'string' && path !== '') return openSchematic(path);
  return undefined;
});

ipcMain.handle(Channel.submitShot, (_event, index: unknown, png: unknown) => {
  if (typeof index === 'number' && png instanceof Uint8Array) return shot?.write(index, png);
  shot?.fail('The window sent a Render that is not PNG bytes');
  return undefined;
});

ipcMain.handle(Channel.failShot, (_event, message: unknown) => {
  shot?.fail(String(message));
});

const skins = new SkinStore({ dir: join(dirname(cacheDir(TARGET_VERSION)), 'skins'), fetch: globalThis.fetch });
ipcMain.handle(Channel.fetchSkin, (_event, request: unknown) => skins.get(request));

registerFeatureHandlers({
  exportFolder: async source => {
    const ref = workspace.versionOfPath(source);
    if (ref && workspace.current) return new StudioFiles(workspace).exportFolder({ ...ref, workspace: workspace.current });
    return undefined;
  },
  window: () => window,
  views: new ViewStore(
    resolveViewFolders({
      explicit: launch?.viewsDir,
      packaged: app.isPackaged,
      mainDir: import.meta.dirname,
      userData: app.getPath('userData'),
      resources: app.isPackaged ? process.resourcesPath : undefined,
      appPath: app.getAppPath(),
    }),
  ),
  gameFiles,
  ...(uiScript === undefined ? {} : { takeDialogAnswer: () => uiScript.takeDialogAnswer() }),
});

/** The tuff-kit checkout the app runs from, if it does: where a Workspace's buildkit link can point. */
function checkoutDir(): string | undefined {
  if (app.isPackaged) return undefined;
  const renderer = repositoryRoot(import.meta.dirname);
  const checkout = renderer === undefined ? undefined : dirname(renderer);
  return checkout !== undefined && existsSync(join(checkout, 'buildkit', 'package.json')) ? checkout : undefined;
}

const workspace = new WorkspaceService({
  settingFile: join(app.getPath('userData'), 'workspace.json'),
  checkout: checkoutDir(),
  targetVersion: TARGET_VERSION,
  onChange: (change) => sendWorkspaceChange(window, change),
});
void workspace.start();
app.on('quit', () => workspace.close());

registerWorkspaceHandlers({
  clientJar: launch?.clientJarPath,
  window: () => window,
  service: workspace,
  families: new FamilyCache(async () => {
    const status = await gameFiles;
    if (!status.ok) throw new Error(status.message);
    return loadAppCatalog(status.jar, TARGET_VERSION);
  }),
  openSchematic: (path) => openSchematic(path),
  ...(uiScript === undefined ? {} : { takeDialogAnswer: () => uiScript.takeDialogAnswer() }),
});

// Thumbnails of Versions: background Renders by a copy of this app, cached outside the repo and the
// Workspace (in a harness run, inside its throwaway profile).
const thumbnails = new ThumbnailMaker({
  dir: shot !== undefined || uiScript !== undefined ? join(app.getPath('userData'), 'thumbnails') : join(cacheDir(TARGET_VERSION), 'thumbnails'),
  jar: async () => {
    const status = await gameFiles;
    return status.ok ? status.jar.path : { reason: status.message };
  },
  command: (jar, schematic, out) =>
    renderCommand({ execPath: process.execPath, defaultApp: process.defaultApp === true, appArg: process.argv[1], jar, schematic, out }),
});
app.on('quit', () => thumbnails.close());
ipcMain.handle(Channel.readThumbnail, async (_event, build: unknown, n: unknown) => {
  const found = await workspace.versionFile(build, n);
  return found.ok ? thumbnails.get(found.file) : found;
});

app.on('second-instance', (_event, _argv, _cwd, data) => {
  const handOff = data as Partial<SecondLaunch> | undefined;
  if (handOff?.args !== undefined && handOff.cwd !== undefined) {
    const path = parseOrReport(handOff.args, handOff.cwd)?.schematicPath;
    if (path !== undefined) void openSchematic(path);
  }
  if (window !== undefined) {
    if (window.isMinimized()) window.restore();
    window.focus();
  }
});

app.on('window-all-closed', () => app.quit());

void app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  serveGameFiles(gameFiles.then((status) => (status.ok ? status.jar : undefined)));
  window = createWindow();
  window.on('closed', () => {
    window = undefined;
  });
  shot?.start();
  if (uiScript !== undefined) void uiScript.run(window);
  startAutoUpdate({ headless: shot !== undefined || uiScript !== undefined });
});
