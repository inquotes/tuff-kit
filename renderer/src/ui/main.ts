import { App } from './app.ts';
import { exposeDebug } from './debug.ts';
import { findElements } from './dom.ts';
import { loadSetting, saveSetting } from './settings.ts';
import { Toast } from './shared/toast.ts';
import { Shell } from './shell/shell.ts';
import { createShotDriver, type ShotDriver } from './shot.ts';
import { WorkspaceStore } from './workspace/store.ts';

let shot: ShotDriver | undefined;
let app: App | undefined;
let shell: Shell | undefined;
try {
  const toast = new Toast(document.body);
  const created: App = new App(window.tuffkit, findElements(), toast, {
    onStartup: (startup) => {
      if (startup.shot !== null) shot = createShotDriver(window.tuffkit, startup.shot, created.viewer);
      if (startup.harness === true) exposeDebug(created, shell);
    },
    onShown: (content, opened) => {
      shell?.schematicShown(opened);
      shot?.onShown(content);
    },
    onFailed: (message) => shot?.onFailed(message),
    viewerShown: () => shell === undefined || shell.area === 'viewer',
  });
  app = created;
  const store = new WorkspaceStore(window.tuffkit, {
    get: (key) => loadSetting<unknown>(key, undefined, (value): value is unknown => true),
    set: (key, value) => saveSetting(key, value),
  });
  shell = new Shell({ api: window.tuffkit, store, app: created, toast, modal: created.modal });
} catch (error) {
  // Without a working viewport (no WebGL, a broken page) say so instead of showing a blank window.
  const message = error instanceof Error ? error.message : String(error);
  const box = document.createElement('div');
  box.className = 'fatal';
  box.textContent = `tuff-kit could not start: ${message}`;
  document.body.replaceChildren(box);
  console.error(error);
}
void shell?.start();
void app?.start().catch((error: unknown) => {
  const notice = document.getElementById('notice');
  const text = document.getElementById('notice-text');
  if (notice !== null && text !== null) {
    text.textContent = `tuff-kit could not start: ${error instanceof Error ? error.message : String(error)}`;
    notice.hidden = false;
  }
});
