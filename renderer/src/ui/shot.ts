/**
 * Window side of a headless launch (`pnpm shot`, `tuff-kit render`): once the Schematic is shown,
 * Render each requested View in order and hand each PNG to main. The scene is built once and only
 * the camera changes between Renders. Any failure, including an uncaught error, is reported to main
 * at once so the harness never waits it out.
 *
 * A View is named as a built-in View or a saved View (by name or file name, from the views folder).
 * Every name is looked up before the first Render, so an unknown View fails fast.
 */

import type { ShotRequest, TuffkitApi } from '../preload/api.ts';
import { Box3, Vector3 } from 'three';
import { cutaway } from '../core/pick/cutaway.ts';
import { parseViewFile } from '../scene/viewFile.ts';
import { resolveFinish } from '../core/orbitFinish.ts';
import { encodeOrbit, orbitRenderer } from './orbit.ts';
import type { BuiltContent } from './content/buildContent.ts';
import { BUILT_IN_VIEWS, DEFAULT_VIEW_NAME, builtInView, findViewByName, type View, type Viewer } from '../scene/index.ts';

const DEFAULT_WIDTH = 1280;
const DEFAULT_HEIGHT = 800;

export interface ShotDriver {
  onShown(content: BuiltContent): void;
  onFailed(message: string): void;
}

export function createShotDriver(api: TuffkitApi, request: ShotRequest, viewer: Viewer): ShotDriver {
  let done = false;
  let started = false;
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

  /** Every requested View, or undefined after reporting the ones that don't exist. */
  const findViews = async (names: readonly string[]): Promise<View[] | undefined> => {
    const builtIns = names.map((name) => builtInView(name));
    if (builtIns.every((v) => v !== undefined)) return builtIns as View[];
    const listing = await api.listViews();
    const views = names.map((name, i) => builtIns[i] ?? findViewByName(listing.views, name)?.view);
    const unknown = names.filter((_, i) => views[i] === undefined);
    if (unknown.length === 0) return views as View[];
    const savedNames = listing.views.map((v) => v.view.name);
    fail(
      `Unknown View${unknown.length === 1 ? '' : 's'} ${unknown.map((n) => `"${n}"`).join(', ')}. ` +
        `Built-in Views: ${BUILT_IN_VIEWS.map((v) => v.name).join(', ')}. ` +
        `Saved Views in ${listing.dir}: ${savedNames.length === 0 ? '(none)' : savedNames.join(', ')}` +
        (listing.problems.length === 0 ? '' : `. Unreadable: ${listing.problems.join('; ')}`),
    );
    return undefined;
  };

  const render = async (content: BuiltContent): Promise<void> => {
    if (request.orbit) {
      const renderer = orbitRenderer();
      try {
        const bytes = await encodeOrbit(renderer, content, request.orbit, new AbortController().signal, (frame, total) => {
          if (frame % 60 === 1) console.info('Orbit frame ' + frame + '/' + total);
        }, request.orbit.finish && resolveFinish(request.orbit.finish, content.volume.size, content.info.blockCount ?? 0));
        if (!done) await api.submitShot(0, bytes);
        done = true;
      } finally { renderer.dispose(); }
      return;
    }
    if (request.studio) {
      await content.prepareLandscapes(api);
      for (const terrain of request.studio.library) content.addTerrain(terrain.name, terrain.bytes);
      for (const [index, job] of request.studio.jobs.entries()) {
        const png = await viewer.capture({ width: 1000, height: 1500, photograph: content.photograph(job.settings) });
        if (done) return;
        await api.submitShot(index, png);
      }
      done = true;
      return;
    }
    if (request.meadow) {
      const png = await viewer.capture({ width: request.width ?? 1000, height: request.height ?? 1500, photograph: content.photograph() });
      if (!done) await api.submitShot(0, png);
      done = true;
      return;
    }
    let views: View[] | undefined;
    if (request.cutaway) {
      const { selection, view } = JSON.parse(request.cutaway);
      const { hidden, min, max } = cutaway(content.volume, selection);
      content.remesh(hidden);
      viewer.setContent(content.object, new Box3(new Vector3(...min), new Vector3(...max)));
      if (typeof view === 'string') views = await findViews([view]);
      else {
        const parsed = parseViewFile(JSON.stringify(view), 'cutaway');
        if (!parsed.ok) throw Error(parsed.message);
        views = [parsed.view];
      }
    } else {
      views = await findViews(request.views.map((name) => name ?? DEFAULT_VIEW_NAME));
    }
    if (views === undefined) return;
    for (const [index, view] of views.entries()) {
      if (done) return;
      const width = request.width ?? DEFAULT_WIDTH;
      const height = request.height ?? (view.aspect === null ? DEFAULT_HEIGHT : Math.round(width / view.aspect));
      viewer.applyView(view);
      const png = await viewer.capture({ width, height, transparent: request.transparent, view });
      if (done) return;
      await api.submitShot(index, png);
    }
    done = true;
  };

  return {
    onShown: (content) => {
      if (done || started) return;
      started = true;
      render(content).catch((error: unknown) => fail(error instanceof Error ? (error.stack ?? error.message) : String(error)));
    },
    onFailed: fail,
  };
}
