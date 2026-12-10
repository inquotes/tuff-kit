/**
 * The Builds area (entry point): `mountBuilds` is what the shell calls. The area itself is in
 * area.ts; the logic that can be pure is in briefDraft.ts, feedbackSession.ts, promptBlock.ts and
 * markdown.ts, each with its tests.
 */

import type { AreaContext, AreaHandle, BuildsRequest } from '../shell/areas.ts';
import { BuildsArea } from './area.ts';
import { ipcThumbnails } from './thumbnails.ts';
import './builds.css';

export function mountBuilds(root: HTMLElement, context: AreaContext): AreaHandle<BuildsRequest> {
  const area = new BuildsArea(root, context, ipcThumbnails(context.api));
  return {
    request: (request) => void area.request(request),
    shown: () => area.shown(),
    hidden: () => area.hidden(),
    idle: () => area.idle,
  };
}
