/** Test helpers for the Workspace store: in-memory storage and made-up Workspace reads. */

import type { WorkspaceSnapshot } from '../../preload/api.ts';
import type { KeyValueStorage } from './freshVersions.ts';

export function memoryStorage(initial: Record<string, unknown> = {}): KeyValueStorage & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = JSON.parse(JSON.stringify(initial)) as Record<string, unknown>;
  return {
    data,
    get: (key) => (key in data ? JSON.parse(JSON.stringify(data[key])) : undefined),
    set: (key, value) => {
      data[key] = JSON.parse(JSON.stringify(value));
    },
  };
}

export function snapshot(dir: string, builds: Record<string, number[]>): WorkspaceSnapshot {
  return {
    dir,
    palettes: [],
    problems: [],
    builds: Object.entries(builds).map(([name, numbers]) => ({
      name,
      dir: `${dir}/builds/${name}`,
      created: 0,
      brief: undefined,
      briefProblem: undefined,
      hasBuildScript: false,
      versions: numbers.map((number) => ({
        number,
        id: `${name}_v${String(number).padStart(3, '0')}`,
        schematic: `${dir}/builds/${name}/${name}_v${String(number).padStart(3, '0')}.litematic`,
        modified: 0,
        hasNotes: false,
        hasFeedback: false,
      })),
      writing: [],
      nextVersion: Math.max(0, ...numbers) + 1,
      defaultPromptKind: numbers.length === 0 ? 'start' : 'revise',
    })),
  };
}
