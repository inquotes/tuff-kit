/**
 * The Warnings section: the load report, grouped and readable. Each group says what happened and
 * how it shows on screen; long lists are cut with a "more" line.
 */

import type { CountedName, LoadReport } from './content/report.ts';
import { h } from './dom.ts';

const MAX_ROWS = 12;

export interface ExtraWarnings {
  /** View files that could not be read. */
  readonly viewProblems: readonly string[];
}

/**
 * Every warning, one line per kind of problem: the load's (`ContentInfo.warnings`) and the View
 * files that could not be read. The status bar and the Warnings heading both count this list.
 */
export function warningLines(loadWarnings: readonly string[], extra: ExtraWarnings): string[] {
  return [...loadWarnings, ...extra.viewProblems.map((problem) => `View file skipped: ${problem}`)];
}

/** Fills the section; returns how many groups it shows. */
export function renderWarnings(section: HTMLElement, report: LoadReport | undefined, lines: readonly string[], extra: ExtraWarnings): number {
  const groups: HTMLElement[] = [];
  const group = (title: string, note: string | undefined, rows: (HTMLElement | string)[]): void => {
    if (rows.length === 0) return;
    const shown = rows.slice(0, MAX_ROWS);
    const list = h('ul', { class: 'warning-list' }, ...shown.map((r) => (typeof r === 'string' ? h('li', {}, r) : h('li', {}, r))));
    if (rows.length > MAX_ROWS) list.append(h('li', { class: 'more' }, `and ${rows.length - MAX_ROWS} more`));
    groups.push(h('section', { class: 'warning-group' }, h('h3', {}, title), note === undefined ? false : h('p', { class: 'note' }, note), list));
  };
  const counted = (items: readonly CountedName[]): HTMLElement[] =>
    items.map((i) => h('span', { class: 'counted' }, h('code', {}, i.name.replace(/^minecraft:/, '')), h('span', { class: 'count' }, `×${i.count.toLocaleString('en')}`)));

  if (report === undefined) {
    group('Load', undefined, [...lines]);
  } else {
    const v = report.versionMismatch;
    if (v !== undefined) {
      const newer = v.schematicDataVersion > v.targetDataVersion;
      group('Target version', 'Blocks that changed between versions may not match.', [
        `Saved by ${newer ? 'a newer' : 'an older'} Minecraft (data version ${v.schematicDataVersion}) than the Target version ${v.targetVersion} (${v.targetDataVersion}).`,
      ]);
    }
    group('Unknown blocks', 'Not defined in the Target version; drawn as magenta cubes.', counted(report.unknownBlocks));
    group('Not drawn yet', 'tuff-kit does not draw these yet; they are left out.', counted(report.notDrawnYet));
    group('No geometry', 'Known blocks that nothing draws.', counted(report.noGeometry));
    group(
      'Missing textures',
      'Drawn with the magenta-and-black checker.',
      report.missingTextures.map((t) => h('code', {}, t.replace(/^minecraft:/, ''))),
    );
    group(
      'Model problems',
      'Blockstate or model files that could not be used as they are.',
      report.resolverProblems.map((p) => h('span', {}, h('code', {}, p.block.replace(/^minecraft:/, '')), `: ${p.problems.join('; ')}`)),
    );
    group('Reading the Schematic', undefined, [...report.readerWarnings]);
    const entities = report.entities;
    if (entities !== undefined) {
      group('Entities drawn as placeholders', 'Drawn as labelled boxes the size of the mob.', counted(entities.placeholders));
      group(
        'Entities drawn without some parts',
        undefined,
        entities.partial.map((p) => h('span', {}, h('code', {}, p.name.replace(/^minecraft:/, '')), `: ${p.missing.join(', ')}`)),
      );
      group('Entities that could not be drawn', 'Drawn as placeholders instead.', [...entities.problems]);
    }
  }
  group('View files', 'These files in the views folder were skipped.', [...extra.viewProblems]);

  if (groups.length === 0) {
    section.replaceChildren(h('p', { class: 'hint ok' }, report === undefined ? 'Nothing to report.' : 'No warnings: every block in this Schematic was drawn.'));
  } else {
    section.replaceChildren(...groups);
  }
  return groups.length;
}
