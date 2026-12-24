/**
 * The parts of the Builds area that are drawn afresh on every change: a Build in the list, the
 * Brief summary, a Version's row, the Copy prompt block. Each takes what it shows and callbacks;
 * none keeps state. Focusable parts carry `data-key`, so `keepFocus` can put the focus back.
 */

import type { WorkspaceBuild, WorkspaceVersion } from '../../preload/api.ts';
import { validationFor } from '../../core/workspace/brief.ts';
import { builtInPalette } from '../../core/workspace/builtInPalettes.ts';
import { versionId } from '../../core/workspace/names.ts';
import { formatSize } from '../../core/workspace/size.ts';
import { h } from '../dom.ts';
import { paletteStrip } from '../shared/paletteStrip.ts';
import { newBadge } from '../shared/toast.ts';
import type { WorkspaceStore } from '../workspace/store.ts';
import { BUILD_TYPES } from './briefDraft.ts';
import { formatWhen, plural, versionLabel } from './domHelpers.ts';
import type { NextChoice, PromptBlockView } from './promptBlock.ts';

/** A small picture of a Version, or a quiet placeholder until (unless) there is one. */
export function thumb(url: string | undefined, className = 'thumb'): HTMLElement {
  const element = h('span', { class: url === undefined ? `${className} none` : className, 'aria-hidden': 'true' });
  if (url !== undefined) element.style.backgroundImage = `url("${url}")`;
  return element;
}

/** When the Build was last worked on: its newest Version, or when it was made. */
export function lastActivity(build: WorkspaceBuild): number {
  return Math.max(build.created, build.versions.at(-1)?.modified ?? 0);
}

export interface ListItemInfo {
  readonly build: WorkspaceBuild;
  readonly selected: boolean;
  readonly hasNew: boolean;
  /** The Version a copied prompt waits for, if any. */
  readonly waitingFor: number | undefined;
  readonly thumbUrl: string | undefined;
  readonly select: () => void;
}

export function buildListItem(info: ListItemInfo): HTMLElement {
  const { build } = info;
  const latest = build.versions.at(-1);
  const sub: (Node | string)[] = [latest === undefined ? 'no Versions yet' : `${versionLabel(latest.number)} · ${plural(build.versions.length, 'Version')}`];
  const writing = build.writing.at(-1);
  if (writing !== undefined) sub.push(' · ', h('span', { class: 'accent' }, `${versionLabel(writing)} arriving…`));
  else if (info.waitingFor !== undefined) sub.push(' · ', h('span', { class: 'accent', title: 'You copied its prompt; it shows up when a Run hands it back' }, `waiting for ${versionLabel(info.waitingFor)}`));
  const button = h(
    'button',
    { type: 'button', class: 'list-item', 'aria-pressed': String(info.selected), 'data-key': `b-${build.name}`, 'data-build': build.name },
    thumb(info.thumbUrl, 'thumb small'),
    h(
      'span',
      { class: 'grow' },
      h('span', { class: 'li-name' }, h('b', {}, build.name), info.hasNew ? newBadge() : undefined),
      h('span', { class: 'li-sub' }, ...sub),
      build.briefProblem === undefined ? undefined : h('span', { class: 'li-sub warn-text' }, 'brief.md can’t be read'),
    ),
  );
  button.addEventListener('click', info.select);
  return button;
}

export interface BriefSummaryInfo {
  readonly build: WorkspaceBuild;
  readonly store: WorkspaceStore;
  readonly edit: () => void;
  readonly showPalette: (name: string) => void;
  readonly showPalettes: () => void;
}

export function briefCard(info: BriefSummaryInfo): HTMLElement[] {
  const { build, store } = info;
  const brief = build.brief;
  const edit = h('button', { type: 'button', class: 'small', 'data-key': 'edit-brief' }, brief === undefined ? 'Write a new Brief…' : 'Edit Brief');
  edit.addEventListener('click', info.edit);
  const head = h('div', { class: 'card-head' }, h('span', { class: 'cap' }, 'Brief'), h('span', { class: 'spacer' }), edit);
  if (brief === undefined) {
    edit.title = 'Fill in a form that writes a whole new brief.md (you are asked first)';
    return [
      head,
      h(
        'div',
        { class: 'brief-problem' },
        h('p', {}, h('b', {}, 'brief.md can’t be read: '), build.briefProblem ?? 'it is missing'),
        h('p', { class: 'dim' }, 'A Run needs a readable Brief. Fix the file in a text editor (this updates by itself), or write a new one here, which replaces what the file holds.'),
      ),
    ];
  }
  const type = brief.buildType ?? 'architectural';
  const palette = store.palette(brief.palette);
  let paletteValue: (Node | string | undefined)[];
  if (brief.palette === '') {
    paletteValue = [h('span', { class: 'dim' }, 'none')];
  } else if (palette === undefined) {
    const go = h('button', { type: 'button', class: 'link', 'data-key': 'brief-palettes' }, 'Palettes →');
    go.addEventListener('click', info.showPalettes);
    paletteValue = [h('span', { class: 'warn-text' }, `${brief.palette} is missing`), h('span', { class: 'dim' }, ` (no palettes/${brief.palette}.yaml; a Run can’t use it) `), go];
  } else {
    const name = h('button', { type: 'button', class: 'link', 'data-key': 'brief-palette', title: 'Open this Palette in Palettes' }, builtInPalette(brief.palette)?.title ?? brief.palette);
    name.addEventListener('click', () => info.showPalette(brief.palette));
    paletteValue = [name, paletteStrip(palette.families, (id) => store.family(id), { mini: true })];
  }
  const refs = brief.references.map((r) => r.replace(/^refs\//, ''));
  const validation: HTMLElement[] = [];
  if (type !== 'architectural') {
    const v = validationFor(brief);
    const checks = ['Disposable world', v.production && 'production', v.containment && 'unintended spawns'];
    validation.push(h('dt', {}, 'Simulation'), h('dd', {}, v.enabled ? checks.filter(Boolean).join(' · ') : 'Off'));
    if (v.enabled && v.target) validation.push(h('dt', {}, 'Performance target'), h('dd', { class: 'kv-text' }, v.target));
    if (v.enabled && v.conditions) validation.push(h('dt', {}, 'Conditions'), h('dd', { class: 'kv-text' }, v.conditions));
  }
  return [
    head,
    h(
      'dl',
      { class: 'kv' },
      h('dt', {}, 'Build type'),
      h('dd', {}, BUILD_TYPES[type].label, ' · ', BUILD_TYPES[type].hint),
      h('dt', {}, 'Palette'),
      h('dd', { class: 'kv-palette' }, ...paletteValue),
      h('dt', {}, 'Size limits'),
      h('dd', {}, brief.size === undefined ? 'Auto' : `${formatSize(brief.size, ' × ')} (X × Y × Z)`),
      type !== 'technical' && h('dt', {}, 'Style'),
      type !== 'technical' && h('dd', {}, brief.style === '' ? h('span', { class: 'dim' }, 'not given') : brief.style),
      ...validation,
      h('dt', {}, 'References'),
      h('dd', {}, refs.length === 0 ? h('span', { class: 'dim' }, 'none') : refs.join(', ')),
    ),
    h('p', { class: brief.body.trim() === '' ? 'idea dim' : 'idea' }, brief.body.trim() === '' ? 'No idea written yet.' : brief.body.trim()),
  ];
}

export interface VersionRowInfo {
  readonly build: string;
  readonly version: WorkspaceVersion;
  readonly latest: boolean;
  readonly selected: boolean;
  readonly isNew: boolean;
  /** Feedback with something in it (as far as is known). */
  readonly feedback: boolean;
  /** Unsaved Feedback in this Version's box. */
  readonly unsaved: boolean;
  readonly thumbUrl: string | undefined;
  readonly select: () => void;
  readonly open: () => void;
  readonly studio: () => void;
  readonly release: () => void;
}

export function versionRow(info: VersionRowInfo): HTMLElement {
  const { version } = info;
  const release = h('button', { type: 'button', 'data-key': 'release-' + version.number }, 'Release');
  release.onclick = event => { event.stopPropagation(); info.release(); };
  const open = h('button', { type: 'button', 'data-key': `open-${version.number}` }, 'Open in Viewer');
  const studio = h('button', { type: 'button', 'data-key': `studio-${version.number}` }, 'Studio');
  studio.addEventListener('click', (event) => {
    event.stopPropagation();
    info.studio();
  });
  open.addEventListener('click', (event) => {
    event.stopPropagation();
    info.open();
  });
  const pill = info.unsaved
    ? h('span', { class: 'pill warn' }, 'Feedback not saved yet')
    : info.feedback
      ? h('span', { class: 'pill ok' }, 'Feedback written')
      : h('span', { class: 'pill' }, 'no Feedback');
  const row = h(
    'div',
    {
      class: info.selected ? 'vrow sel' : 'vrow',
      tabindex: '0',
      role: 'button',
      'aria-pressed': String(info.selected),
      'aria-label': `${version.id}${info.latest ? ', latest' : ''}`,
      'data-key': `v-${version.number}`,
      'data-version': String(version.number),
    },
    thumb(info.thumbUrl),
    h(
      'span',
      { class: 'v-name' },
      h('span', {}, h('b', {}, version.id), info.isNew ? newBadge() : undefined, info.latest ? h('span', { class: 'pill' }, 'latest') : undefined),
      h('span', { class: 'dim v-when' }, formatWhen(version.modified)),
    ),
    h('span', { class: 'v-fb' }, pill),
    h('span', { class: 'v-open' }, open, studio, release),
  );
  row.addEventListener('click', info.select);
  row.addEventListener('keydown', (event) => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target === row) {
      event.preventDefault();
      info.select();
    }
  });
  return row;
}

/** A Version whose Schematic a Run is still writing: shown arriving, not openable. */
export function writingRow(build: string, n: number): HTMLElement {
  return h(
    'div',
    { class: 'vrow writing', 'data-writing': String(n) },
    h('span', { class: 'thumb none arriving', 'aria-hidden': 'true' }),
    h('span', { class: 'v-name' }, h('b', {}, versionId(build, n)), h('span', { class: 'dim v-when' }, 'being written by a Run…')),
    h('span', { class: 'v-fb' }, h('span', { class: 'pill' }, 'arriving')),
    h('span', { class: 'v-open' }),
  );
}

export interface PromptBlockInfo {
  readonly view: PromptBlockView;
  readonly choice: NextChoice;
  readonly line: string | undefined;
  readonly copying: boolean;
  readonly choose: (choice: NextChoice) => void;
  readonly copy: () => void;
  readonly stopWatching: () => void;
}

export function promptBlock(info: PromptBlockInfo): HTMLElement {
  const { view } = info;
  const row = h('div', { class: 'row' });
  if (view.showChoice) {
    const choices: [NextChoice, string, string][] = [
      ['revise', 'Revise', 'The next Run changes the latest Version using your Feedback on it'],
      ['fresh', 'Fresh take', 'The next Run starts over from the Brief; Version numbers go on'],
    ];
    row.append(
      h(
        'div',
        { class: 'segmented', role: 'group', 'aria-label': 'What the next Run does' },
        ...choices.map(([choice, label, title]) => {
          const button = h('button', { type: 'button', class: 'small', title, 'aria-pressed': String(info.choice === choice), 'data-key': `choice-${choice}` }, label);
          button.addEventListener('click', () => info.choose(choice));
          return button;
        }),
      ),
    );
  }
  const copy = h(
    'button',
    { type: 'button', class: 'primary', 'data-key': 'copy-prompt', title: 'Copies one line to paste into an agent session started in the tuff-kit folder (not the Build folder)' },
    info.copying ? 'Copying…' : 'Copy prompt',
  );
  copy.disabled = info.copying;
  copy.addEventListener('click', info.copy);
  row.append(copy);
  const parts: HTMLElement[] = [row];
  if (view.watching !== undefined) {
    const stop = h('button', { type: 'button', class: 'quiet small', title: 'Stop waiting for it here', 'aria-label': 'Stop waiting', 'data-key': 'stop-watching' }, '✕');
    stop.addEventListener('click', info.stopWatching);
    parts.push(h('div', { class: view.watching.writing ? 'waiting writing' : 'waiting', title: view.watching.title }, h('span', {}, view.watching.text), stop));
  }
  if (view.warning !== undefined) parts.push(h('div', { class: 'fb-warn' }, view.warning));
  // The skills live in the tuff-kit folder, so a session started anywhere else (the Build folder, say) doesn't
  // have them. The path in the line reads like "go here", so say where to run it right above the line.
  const outcome = view.showChoice ? 'add a Version to the Build' : 'create the Build';
  parts.push(h('div', { class: 'cp-where' }, `Run the prompt in the tuff-kit folder to ${outcome} in your Workspace:`));
  parts.push(h('div', { class: 'cp-line', title: 'The line Copy prompt gives' }, info.line ?? ' '));
  return h('div', { class: 'cp' }, ...parts);
}
