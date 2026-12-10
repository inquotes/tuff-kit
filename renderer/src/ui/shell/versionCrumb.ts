/**
 * The crumb in the Viewer's toolbar while the open Schematic is a Version of a Build:
 * the Build's name (back to that Build in Builds), a Version selector, and "Feedback →" (that
 * Version in Builds, with its Feedback box). Hidden for any other Schematic.
 */

import type { VersionRef } from '../../preload/api.ts';
import { h } from '../dom.ts';
import type { WorkspaceStore } from '../workspace/store.ts';
import type { Navigation } from './areas.ts';

export function versionLabel(number: number): string {
  return `v${String(number).padStart(3, '0')}`;
}

export class VersionCrumb {
  private shown: VersionRef | undefined;
  private readonly buildButton = h('button', { type: 'button', class: 'link crumb-build', title: 'Back to this Build in Builds' });
  private readonly select = h('select', { class: 'crumb-version', title: 'Open another Version of this Build', 'aria-label': 'Version' });
  private readonly feedbackButton = h('button', { type: 'button', class: 'quiet small crumb-feedback', title: 'Write Feedback on this Version in Builds' }, 'Feedback →');

  constructor(
    private readonly element: HTMLElement,
    private readonly store: WorkspaceStore,
    private readonly nav: Navigation,
  ) {
    element.replaceChildren(this.buildButton, this.select, this.feedbackButton);
    element.hidden = true;
    this.buildButton.addEventListener('click', () => {
      if (this.shown !== undefined) nav.showBuild(this.shown.build);
    });
    this.feedbackButton.addEventListener('click', () => {
      if (this.shown !== undefined) nav.showBuild(this.shown.build, { version: this.shown.number, focus: 'feedback' });
    });
    this.select.addEventListener('change', () => {
      const shown = this.shown;
      const number = Number(this.select.value);
      if (shown === undefined || number === shown.number) return;
      // Stay on what is shown until the other Version is (opening may fail).
      this.select.value = String(shown.number);
      void nav.openVersion({ build: shown.build, number });
      this.select.blur();
    });
    store.subscribe((update) => {
      if (update.snapshot || update.fresh) this.render();
    });
  }

  /** The Version now shown in the Viewer, or undefined for a Schematic that is not one. */
  show(version: VersionRef | undefined): void {
    this.shown = version;
    this.render();
  }

  private render(): void {
    const shown = this.shown;
    this.element.hidden = shown === undefined;
    if (shown === undefined) return;
    this.buildButton.textContent = shown.build;
    const listed = this.store.build(shown.build)?.versions.map((v) => v.number) ?? [];
    const numbers = listed.includes(shown.number) ? listed : [...listed, shown.number].sort((a, b) => a - b);
    this.select.replaceChildren(
      ...numbers.map((n) => {
        const isNew = this.store.isNew({ build: shown.build, number: n });
        return h('option', { value: String(n), selected: n === shown.number }, isNew ? `${versionLabel(n)} · new` : versionLabel(n));
      }),
    );
    this.select.value = String(shown.number);
  }
}
