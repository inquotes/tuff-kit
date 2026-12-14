/**
 * What Palettes, Builds and Studio show while there is no usable Workspace: why,
 * and the way to one (Settings, or setting the folder up right here).
 */

import type { WorkspaceStatus } from '../../preload/api.ts';
import { h } from '../dom.ts';
import type { Toast } from '../shared/toast.ts';
import type { WorkspaceStore } from '../workspace/store.ts';

export interface GateContext {
  readonly store: WorkspaceStore;
  readonly toast: Toast;
  readonly openSettings: () => void;
}

const KEPT = {
  studio: 'Studio photographs are kept with each Build',
  palettes: 'Custom Palettes are kept in your Workspace',
  builds: 'Builds are kept in your Workspace',
};

/** Fills `target` with the empty state for this status (nothing while it is still unknown). */
export function renderGate(target: HTMLElement, area: keyof typeof KEPT, status: WorkspaceStatus | undefined, context: GateContext): void {
  const settings = (label: string, primary = false): HTMLButtonElement => {
    const button = h('button', { type: 'button', class: primary ? 'primary' : undefined }, label);
    button.addEventListener('click', () => context.openSettings());
    return button;
  };
  const card = (title: string, ...body: (Node | string | undefined)[]): HTMLElement =>
    h('div', { class: 'gate-card' }, h('p', { class: 'cap' }, KEPT[area]), h('h2', {}, title), ...body.filter((b) => b !== undefined));

  if (status === undefined) {
    target.replaceChildren();
    return;
  }
  switch (status.state) {
    case 'unset':
      target.replaceChildren(
        card(
          'No Workspace yet',
          h('p', {}, 'A Workspace is a private folder of your own that holds ', h('code', {}, 'palettes/'), ' and ', h('code', {}, 'builds/'), ', apart from the toolkit. Choose one to start; an empty folder is fine.'),
          h('div', { class: 'gate-buttons' }, settings('Choose a Workspace…', true)),
        ),
      );
      return;
    case 'missing':
      target.replaceChildren(
        card(
          'The Workspace folder is gone',
          h('p', {}, h('code', { class: 'path' }, status.dir)),
          h('p', { class: 'dim' }, `${status.message}. It is still the Workspace: this comes back by itself when the folder does.`),
          h('div', { class: 'gate-buttons' }, settings('Settings…')),
        ),
      );
      return;
    case 'not-a-workspace': {
      const setUp = h('button', { type: 'button', class: 'primary' }, 'Set it up');
      setUp.addEventListener('click', async () => {
        setUp.disabled = true;
        try {
          const result = await context.store.setUp();
          if (!result.ok) context.toast.show(`Could not set up the Workspace: ${result.message}`, { duration: 8000 });
        } catch (error) {
          context.toast.show(`Could not set up the Workspace: ${error instanceof Error ? error.message : String(error)}`, { duration: 8000 });
        } finally {
          setUp.disabled = false;
        }
      });
      target.replaceChildren(
        card(
          'This folder is not a Workspace yet',
          h('p', {}, h('code', { class: 'path' }, status.dir)),
          h(
            'p',
            { class: 'dim' },
            status.empty ? 'It is empty. ' : 'It has no palettes/ or builds/ folder. ',
            'Setting it up makes those two folders in it',
            status.canLinkBuildkit ? ' and links buildkit, so build scripts there can use it.' : '.',
          ),
          h('div', { class: 'gate-buttons' }, setUp, settings('Settings…')),
        ),
      );
      return;
    }
    case 'ready':
      target.replaceChildren(h('div', { class: 'gate-card quiet' }, h('p', { class: 'dim' }, 'Reading the Workspace…')));
      return;
  }
}
