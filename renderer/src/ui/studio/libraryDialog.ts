import { photoNameProblem } from '../../core/photo.ts';
import { slugify } from '../../core/workspace/names.ts';
import type { TerrainAction } from '../../preload/api.ts';
import { h } from '../dom.ts';
import type { Modal } from '../modal.ts';
import { picker } from './controls.ts';

export function libraryDialog(modal: Modal, names: string[], snapshot?: (name: string) => Uint8Array) {
  const mode = picker('Landscape source', {
    ...(snapshot ? { save: 'Save current scenery' } : {}),
    import: 'Import a .litematic', world: 'Import a Java world',
  });
  const name = h('input', { type: 'text', 'aria-label': 'Landscape name', placeholder: 'e.g. riverside' });
  const hint = h('p');
  const path = h('small');
  const number = (label: string, value: number) => h('input', { type: 'number', value: String(value), 'aria-label': label });
  const ground = number('Ground layer', 0);
  const x = number('X', 0), y = number('Y', 63), z = number('Z', 0);
  const origin = h('label', {}, 'Ground layer', ground);
  const xyz = h('div', {}, ...[x,y,z].map(input => h('label', {}, input.getAttribute('aria-label')!, input)));
  const error = h('small', { role: 'alert' });
  function sync() {
    origin.hidden = mode.value !== 'import';
    xyz.hidden = mode.value !== 'world';
    hint.textContent = mode.value === 'save' ? 'Freeze this clearing and scenery without the Build. All Builds in this Workspace can use it.'
      : mode.value === 'import' ? 'The Build sits in the center. Count up from 0 at the bottom to the block it stands on.'
      : 'Close the world first. Choose a Java 1.18+ world or region folder. Enter the center ground block under the Build. The 161 × 161 area must already exist.';
    path.textContent = 'landscapes/' + (slugify(name.value) || '…') + '.litematic';
    error.textContent = '';
  }
  name.oninput = mode.onchange = sync;
  sync();
  return new Promise<TerrainAction | undefined>(resolve => {
    let action: TerrainAction | undefined;
    modal.open({ title: 'Landscape library', className: 'st-terrain',
      body: [mode, hint, origin, xyz, h('label', {}, 'Landscape name', name), path, error],
      buttons: [{ label: 'Cancel' }, { label: 'Continue', primary: true, action: () => {
        const id = slugify(name.value);
        const problem = photoNameProblem(id) || (names.includes(id) && 'This landscape already exists.');
        const inputs = mode.value === 'world' ? [x,y,z] : mode.value === 'import' ? [ground] : [];
        if (problem || inputs.some(i => !Number.isSafeInteger(i.valueAsNumber))) {
          error.textContent = problem || 'Enter whole block coordinates.';
          return false;
        }
        try {
          if (mode.value === 'save') action = { kind: 'save', name: id, bytes: snapshot!(id) };
          else if (mode.value === 'import') action = { kind: 'import', name: id, ground: ground.valueAsNumber };
          else action = { kind: 'world', name: id, x: x.valueAsNumber, y: y.valueAsNumber, z: z.valueAsNumber };
        } catch (e) { error.textContent = (e as Error).message; return false; }
        return true;
      } }], onClose: () => resolve(action) });
  });
}
