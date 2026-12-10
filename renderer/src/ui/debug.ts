/**
 * Dev harness hooks (`pnpm ui-shot`), exposed as `window.tuffkitDebug` only when main started the
 * window with a UI script. Lets a script wait for the app to settle and find where things are.
 */

import type { App } from './app.ts';
import type { AreaName } from './shell/areas.ts';
import type { Shell } from './shell/shell.ts';

export interface TuffkitDebug {
  started(): boolean;
  /** No load, re-mesh, preview or Workspace read pending. */
  idle(): boolean;
  readonly app: App;
  /** The rail and areas; `shell.store` is the Workspace store. */
  readonly shell: Shell | undefined;
  /** The area showing. */
  area(): AreaName | undefined;
  /** The toast's text, '' when none is showing. */
  toast(): string;
  /** Client point of the centre of a cell's top face (volume cell coordinates), for scripted clicks. */
  pointOfCell(x: number, y: number, z: number, face?: 'top' | 'centre'): [number, number];
  /** The selected block, as the Block section shows it. */
  selected(): { id: string; cell: readonly number[]; position: readonly number[] } | undefined;
  /** The ID of the block at a volume cell. */
  blockAt(x: number, y: number, z: number): string | undefined;
}

declare global {
  interface Window {
    tuffkitDebug?: TuffkitDebug;
  }
}

export function exposeDebug(app: App, shell: Shell | undefined): void {
  const blockAt = (x: number, y: number, z: number): string | undefined => {
    const volume = app.content?.volume;
    if (volume === undefined) return undefined;
    const [sx, sy, sz] = volume.size;
    if (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) return undefined;
    return volume.states[volume.cells[x + z * sx + y * sx * sz]!]!.name;
  };
  window.tuffkitDebug = {
    started: () => app.hasStarted && (shell === undefined || shell.hasStarted),
    idle: () => app.idle && (shell === undefined || shell.idle),
    app,
    shell,
    area: () => shell?.area,
    toast: () => document.querySelector<HTMLElement>('.toast-bar:not([hidden]) .toast-message')?.textContent ?? '',
    pointOfCell: (x, y, z, face = 'top') => app.viewer.clientPointOf([x + 0.5, face === 'top' ? y + 1 : y + 0.5, z + 0.5]),
    selected: () => {
      const s = app.inspector.selected;
      const volume = app.content?.volume;
      if (s === undefined || volume === undefined) return undefined;
      return {
        id: volume.states[volume.cells[s.index]!]!.name,
        cell: s.cell,
        position: [volume.origin[0] + s.cell[0], volume.origin[1] + s.cell[1], volume.origin[2] + s.cell[2]],
      };
    },
    blockAt,
  };
}
