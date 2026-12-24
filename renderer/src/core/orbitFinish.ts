export type Theme = 'meadow' | 'dusk' | 'drift' | 'ancient' | 'workshop';
export interface Sound {
  music: Theme | 'off' | 'auto' | 'custom';
  variation: number;
  volume: number;
  ambience: number;
  wav?: Uint8Array;
}
export interface Graphics {
  brand: string;
  position: 'left' | 'center' | 'right';
  size: number;
  opacity: number;
  title: string;
  facts: string;
  cta: string;
}
export interface Finish { sound: Sound; graphics: Graphics; key: string; scene: string }

export const musicChoices = {
  off: 'Off', auto: 'Auto per Build', meadow: 'Meadow', dusk: 'Dusk', drift: 'Drift',
  ancient: 'Ancient', workshop: 'Workshop', custom: 'Custom WAV',
};
export const finishChoices = {
  clean: 'Clean master', scenic: 'Pinterest · Scenic', grid: 'Pinterest · Site grid',
};
export const maxWavBytes = 32 * 1024 * 1024;

export function finishPreset(preset: keyof typeof finishChoices): Pick<Finish, 'sound' | 'graphics'> {
  const social = preset !== 'clean';
  return {
    sound: { music: social ? 'auto' : 'off', variation: 1, volume: 0.85, ambience: preset === 'scenic' ? 0.2 : 0 },
    graphics: {
      brand: social ? 'tuffbuilds.com' : '', position: 'left', size: 1, opacity: 0.85,
      title: social ? '{build}' : '', facts: preset === 'grid' ? '{footprint} · {blocks} blocks' : '',
      cta: social ? 'Get the Litematica schematic' : '',
    },
  };
}

/** Expand copy for each actual Build, including in a batch. Never derive facts from preview geometry. */
export function resolveFinish(input: Finish, size: readonly number[], count: number): Finish {
  const name = input.key.replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  const expand = (text: string) => text.replaceAll('{build}', () => name)
    .replaceAll('{footprint}', size[0] + ' × ' + size[2]).replaceAll('{height}', String(size[1]))
    .replaceAll('{blocks}', count.toLocaleString('en-US'));
  const g = input.graphics;
  const sound = { ...input.sound };
  // Zero selects a repeatable variation per Build for unattended batches.
  if (sound.variation === 0) {
    let index = 0;
    for (const c of input.key + '/' + input.scene) index = (index * 2 + c.charCodeAt(0)) % 3;
    sound.variation = index + 1;
  }
  return { ...input, sound, graphics: { ...g, title: expand(g.title), facts: expand(g.facts), cta: expand(g.cta) } };
}

export function finishScene(orbit: { background?: string; landscape?: string }) {
  return orbit.landscape ?? (orbit.background?.startsWith('#') ? 'solid' : orbit.background ?? 'studio');
}
