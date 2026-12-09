/**
 * Window side of the dev screenshot harness (`pnpm shot`): once the Schematic is
 * shown, Render the requested View and hand the PNG to main. Any failure, including
 * an uncaught error, is reported to main at once so the harness never waits it out.
 *
 * `--view` names a built-in View or a saved View (by name or file name, from the views folder).
 */

import type { ShotRequest, TuffkitApi } from '../preload/api';
import { BUILT_IN_VIEWS, DEFAULT_VIEW_NAME, builtInView, findViewByName, type View, type Viewer } from '../scene';

const DEFAULT_WIDTH = 1280;
const DEFAULT_HEIGHT = 800;

export interface ShotDriver {
  onShown(): void;
  onFailed(message: string): void;
}

export function createShotDriver(api: TuffkitApi, request: ShotRequest, viewer: Viewer): ShotDriver {
  let done = false;
  const fail = (message: string): void => {
    if (done) return;
    done = true;
    void api.failShot(message);
  };

  window.addEventListener('error', (event) => fail(`Uncaught error: ${event.message}`));
  window.addEventListener('unhandledrejection', (event) => {
    const reason: unknown = event.reason;
    fail(`Unhandled rejection: ${reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)}`);
  });

  const findView = async (name: string): Promise<View | undefined> => {
    const builtIn = builtInView(name);
    if (builtIn !== undefined) return builtIn;
    const listing = await api.listViews();
    const saved = findViewByName(listing.views, name)?.view;
    if (saved === undefined) {
      const savedNames = listing.views.map((v) => v.view.name);
      fail(
        `Unknown View "${name}". Built-in Views: ${BUILT_IN_VIEWS.map((v) => v.name).join(', ')}. ` +
          `Saved Views in ${listing.dir}: ${savedNames.length === 0 ? '(none)' : savedNames.join(', ')}` +
          (listing.problems.length === 0 ? '' : `. Unreadable: ${listing.problems.join('; ')}`),
      );
    }
    return saved;
  };

  const render = async (): Promise<void> => {
    const view = await findView(request.view ?? DEFAULT_VIEW_NAME);
    if (view === undefined) return;
    const width = request.width ?? DEFAULT_WIDTH;
    const height = request.height ?? (view.aspect === null ? DEFAULT_HEIGHT : Math.round(width / view.aspect));
    viewer.applyView(view);
    const png = await viewer.capture({ width, height, transparent: request.transparent, view });
    if (done) return;
    done = true;
    await api.submitShot(png);
  };

  return {
    onShown: () => {
      if (done) return;
      render().catch((error: unknown) => fail(error instanceof Error ? (error.stack ?? error.message) : String(error)));
    },
    onFailed: fail,
  };
}
