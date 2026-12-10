import type { LaunchInfo, WorkspaceStatus } from '../../preload/api.ts';
import type { AreaName } from './areas.ts';

/**
 * The area the window starts in: the Viewer when a Schematic is being opened or a harness drives
 * the window; otherwise Builds when there is a Workspace to show, and the Viewer when there isn't
 * (the app is still a plain viewer without one).
 */
export function initialArea(launch: LaunchInfo, status: WorkspaceStatus | undefined): AreaName {
  if (launch.opensSchematic || launch.scripted) return 'viewer';
  return status?.state === 'ready' ? 'builds' : 'viewer';
}
