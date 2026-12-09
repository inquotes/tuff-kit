import { App } from './app.ts';
import { exposeDebug } from './debug.ts';
import { findElements } from './dom.ts';
import { createShotDriver, type ShotDriver } from './shot.ts';

let shot: ShotDriver | undefined;
let app: App | undefined;
try {
  const created: App = new App(window.tuffkit, findElements(), {
    onStartup: (startup) => {
      if (startup.shot !== null) shot = createShotDriver(window.tuffkit, startup.shot, created.viewer);
      if (startup.harness === true) exposeDebug(created);
    },
    onShown: () => shot?.onShown(),
    onFailed: (message) => shot?.onFailed(message),
  });
  app = created;
} catch (error) {
  // Without a working viewport (no WebGL, a broken page) say so instead of showing a blank window.
  const message = error instanceof Error ? error.message : String(error);
  const box = document.createElement('div');
  box.className = 'fatal';
  box.textContent = `tuff-kit could not start: ${message}`;
  document.body.replaceChildren(box);
  console.error(error);
}
void app?.start().catch((error: unknown) => {
  const notice = document.getElementById('notice');
  const text = document.getElementById('notice-text');
  if (notice !== null && text !== null) {
    text.textContent = `tuff-kit could not start: ${error instanceof Error ? error.message : String(error)}`;
    notice.hidden = false;
  }
});
