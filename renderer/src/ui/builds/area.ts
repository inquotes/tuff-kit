/**
 * The Builds area: the list of Builds on the left; on the right the selected Build (Copy prompt,
 * Brief, Versions, and the selected Version's notes and Feedback) or the Brief form.
 *
 * Drawing: everything is drawn again on each Workspace change, except what the owner may be typing
 * in. The Brief form is built once while open; a Version's notes and Feedback box are built once
 * while it is selected and never detached (see `reconcile`), so a Version arriving mid-sentence
 * neither blurs the box nor moves the cursor. Buttons get their focus back by `data-key`.
 *
 * Feedback: one `FeedbackSession` per Version that has been shown, kept for the whole session of
 * the app, so text survives switching Versions and Builds. Unsaved text is flushed when another
 * Version or Build is selected, before Copy prompt, when the box loses focus, when the area is
 * hidden and when the window closes.
 */

import type { TuffkitApi, VersionRef, WorkspaceBuild, WorkspaceEvent, WorkspaceSnapshot } from '../../preload/api.ts';
import { versionFileName, versionId } from '../../core/workspace/names.ts';
import { h } from '../dom.ts';
import { openPublication } from './publication.ts';
import type { Modal } from '../modal.ts';
import { code, type Toast } from '../shared/toast.ts';
import type { AreaContext, BuildsRequest, Navigation } from '../shell/areas.ts';
import type { WorkspaceStore } from '../workspace/store.ts';
import { BriefForm, type FormMode } from './briefForm.ts';
import { formatClock, keepFocus, plural, reconcile, versionLabel } from './domHelpers.ts';
import { FeedbackBox } from './feedbackBox.ts';
import { FeedbackSession } from './feedbackSession.ts';
import { NotesBox } from './notesBox.ts';
import { ValidationPanel } from './validationPanel.ts';
import { nextKind, promptBlockView, watchingEnded, type NextChoice, type Watching } from './promptBlock.ts';
import { NO_THUMBNAILS, type Thumbnails } from './thumbnails.ts';
import { briefCard, buildListItem, lastActivity, promptBlock, versionRow, writingRow } from './views.ts';

/** The selected Version's notes and Feedback, built once while it stays selected. */
interface Detail {
  readonly key: string;
  readonly build: string;
  readonly number: number;
  readonly element: HTMLElement;
  readonly validation: ValidationPanel;
  readonly notes: NotesBox;
  readonly box: FeedbackBox;
  readonly notice: HTMLElement;
  /** The box was made editable (the Version was the latest when selected). */
  readonly editable: boolean;
}

export class BuildsArea {
  private readonly api: TuffkitApi;
  private readonly store: WorkspaceStore;
  private readonly nav: Navigation;
  private readonly toast: Toast;
  private readonly modal: Modal;
  private readonly thumbnails: Thumbnails;

  // Layout.
  private readonly listItems = h('div', { class: 'blist-items', role: 'list', 'aria-label': 'Builds' });
  private readonly listFoot = h('div', { class: 'blist-foot' });
  private readonly scroller = h('div', { class: 'bdetail' });
  private readonly inner = h('div', { class: 'bdetail-inner' });
  // The Build page, kept while shown and drawn again in parts.
  private readonly page = h('div', { class: 'bpage' });
  private readonly head = h('div', { class: 'bhead' });
  private readonly pageProblems = h('div', { class: 'page-problems' });
  private readonly brief = h('div', { class: 'card brief-card' });
  private readonly versionsHead = h('div', { class: 'card-head' });
  private readonly versionList = h('div', { class: 'vlist' });
  private readonly versionsCard = h('div', { class: 'card versions-card' }, this.versionsHead, this.versionList);

  // State.
  private visible = false;
  /** The Build shown (when no form is open); undefined: the first one. */
  private current: string | undefined;
  private form: BriefForm | undefined;
  private readonly selected = new Map<string, number>();
  private readonly choices = new Map<string, NextChoice>();
  private readonly watching = new Map<string, Watching>();
  private readonly sessions = new Map<string, FeedbackSession>();
  private readonly sessionMarks = new Map<string, string>();
  private readonly promptLines = new Map<string, string>();
  private readonly promptReads = new Set<string>();
  private detail: Detail | undefined;
  private pendingFocus: { readonly build: string; readonly number: number | undefined } | undefined;
  private copying = false;
  private drawQueued = false;
  private closing = false;

  constructor(
    private readonly root: HTMLElement,
    context: AreaContext,
    thumbnails: Thumbnails = NO_THUMBNAILS,
  ) {
    this.api = context.api;
    this.store = context.store;
    this.nav = context.nav;
    this.toast = context.toast;
    this.modal = context.modal;
    this.thumbnails = thumbnails;

    const newBuild = h('button', { type: 'button', class: 'small', 'data-key': 'new-build' }, '+ New Build');
    newBuild.addEventListener('click', () => void this.openNewForm());
    const list = h('aside', { class: 'blist' }, h('div', { class: 'blist-head' }, h('span', { class: 'cap' }, 'Builds'), h('span', { class: 'spacer' }), newBuild), this.listItems, this.listFoot);
    this.scroller.append(this.inner);
    this.page.append(this.head, this.pageProblems, this.brief, this.versionsCard);
    root.classList.add('builds-root');
    root.append(list, this.scroller);

    this.store.subscribe((update) => {
      this.handleEvents(update.events);
      this.queueDraw();
    });
    this.thumbnails.subscribe(() => this.queueDraw());
    window.addEventListener('beforeunload', (event) => this.beforeUnload(event));
    this.draw();
  }

  // --- The shell's handle ----------------------------------------------------------------------

  async request(request: BuildsRequest): Promise<void> {
    if (request.kind === 'new-build') {
      await this.openNewForm(request.palette);
      return;
    }
    if (this.form !== undefined) {
      if (!(await this.form.confirmLeave())) return;
      this.closeForm();
    }
    this.showBuild(request.build);
    if (request.version !== undefined) this.selectVersion(request.build, request.version);
    if (request.focus === 'feedback') this.pendingFocus = { build: request.build, number: request.version };
    this.draw();
  }

  shown(): void {
    this.visible = true;
    void this.store.loadFamilies();
    // Evidence in scratch/ can change while the Builds area is hidden.
    if (this.detail && !this.detail.validation.busy) this.detail.validation.reload(this.store.build(this.detail.build)?.brief);
    this.draw();
  }

  hidden(): void {
    this.visible = false;
    void this.flushAll();
  }

  get idle(): boolean {
    if (this.drawQueued || this.copying || this.promptReads.size > 0) return false;
    if (this.form?.busy === true) return false;
    if (this.detail?.notes.busy || this.detail?.validation.busy) return false;
    for (const session of this.sessions.values()) if (session.busy) return false;
    return this.thumbnails.idle();
  }

  // --- Drawing ---------------------------------------------------------------------------------

  private queueDraw(): void {
    if (this.drawQueued) return;
    this.drawQueued = true;
    queueMicrotask(() => {
      this.drawQueued = false;
      this.draw();
    });
  }

  private draw(): void {
    const snapshot = this.store.snapshot;
    if (snapshot === undefined) return;
    keepFocus(this.listItems, () => this.drawList(snapshot));
    this.drawFoot(snapshot);
    if (this.form !== undefined) {
      if (this.inner.firstChild !== this.form.element || this.inner.childNodes.length !== 1) reconcile(this.inner, [this.form.element]);
      this.form.update();
      return;
    }
    const build = this.shownBuild(snapshot);
    if (build === undefined) {
      this.dropDetail();
      reconcile(this.inner, [this.noBuild(snapshot)]);
      return;
    }
    reconcile(this.inner, [this.page]);
    this.drawPage(build, snapshot);
  }

  /** The Builds, most recently worked on first. */
  private sorted(snapshot: WorkspaceSnapshot): WorkspaceBuild[] {
    return [...snapshot.builds].sort((a, b) => lastActivity(b) - lastActivity(a) || a.name.localeCompare(b.name));
  }

  private shownBuild(snapshot: WorkspaceSnapshot): WorkspaceBuild | undefined {
    if (this.current !== undefined) return snapshot.builds.find((b) => b.name === this.current);
    return this.sorted(snapshot)[0];
  }

  private drawList(snapshot: WorkspaceSnapshot): void {
    const builds = this.sorted(snapshot);
    const shown = this.form === undefined ? this.shownBuild(snapshot)?.name : this.form.build;
    if (builds.length === 0) {
      this.listItems.replaceChildren(h('p', { class: 'dim blist-empty' }, 'No Builds yet.'));
      return;
    }
    this.listItems.replaceChildren(
      ...builds.map((build) => {
        const latest = build.versions.at(-1);
        const watching = this.watching.get(build.name);
        return buildListItem({
          build,
          selected: build.name === shown && (this.form === undefined || this.form.mode.kind !== 'new'),
          hasNew: this.store.hasNew(build.name),
          waitingFor: watching !== undefined && !watchingEnded(watching, build) ? watching.number : undefined,
          thumbUrl: latest === undefined ? undefined : this.thumbnails.url(build, latest),
          select: () => void this.chooseBuild(build.name),
        });
      }),
    );
  }

  private drawFoot(snapshot: WorkspaceSnapshot): void {
    const parts: (Node | string)[] = [h('span', { class: 'blist-path', title: `${snapshot.dir}/builds` }, `\u200e${snapshot.dir}/builds\u200e`)];
    if (snapshot.problems.length > 0) {
      const button = h('button', { type: 'button', class: 'link warn-text', 'data-key': 'problems' }, `⚠ ${plural(snapshot.problems.length, 'problem')} in the Workspace`);
      button.addEventListener('click', () => this.showProblems());
      parts.unshift(button);
    }
    keepFocus(this.listFoot, () => this.listFoot.replaceChildren(...parts));
  }

  private noBuild(snapshot: WorkspaceSnapshot): HTMLElement {
    if (snapshot.builds.length > 0 && this.current !== undefined) {
      const back = h('button', { type: 'button' }, 'Show the latest Build');
      back.addEventListener('click', () => {
        this.current = undefined;
        this.draw();
      });
      return h(
        'div',
        { class: 'empty-detail' },
        h('div', { class: 'h1' }, this.current),
        h('p', {}, this.store.busy ? 'Reading the Workspace…' : `There is no Build named ${this.current} in ${snapshot.dir}/builds (any more).`),
        back,
      );
    }
    const create = h('button', { type: 'button', class: 'primary', 'data-key': 'empty-new' }, '+ New Build');
    create.addEventListener('click', () => void this.openNewForm());
    return h(
      'div',
      { class: 'empty-detail' },
      h('div', { class: 'h1' }, 'No Builds yet'),
      h('p', {}, 'Choose a Build type and describe your idea. You can also add size limits and reference pictures.'),
      h(
        'ol',
        { class: 'loop' },
        h('li', {}, 'Write the Brief.'),
        h('li', {}, 'Copy prompt, and run the line in an agent session started in the tuff-kit folder (not the Build folder).'),
        h('li', {}, 'The Version the Run hands back shows up here; open it in the Viewer.'),
        h('li', {}, 'Write Feedback on it, and Copy prompt again.'),
      ),
      create,
    );
  }

  private drawPage(build: WorkspaceBuild, snapshot: WorkspaceSnapshot): void {
    // Watching ends when its Version arrives.
    const watching = this.watching.get(build.name);
    if (watching !== undefined && watchingEnded(watching, build)) this.watching.delete(build.name);

    // Selecting marks a Version seen, so a Build is only given a selection while it is in view.
    const latest = build.versions.at(-1);
    let selected = this.selectedNumber(build);
    if (selected === undefined && latest !== undefined && this.visible) {
      this.selectVersion(build.name, latest.number);
      selected = latest.number;
    }

    keepFocus(this.head, () => this.drawHead(build));
    this.drawPageProblems(build, snapshot);
    keepFocus(this.brief, () =>
      this.brief.replaceChildren(
        ...briefCard({
          build,
          store: this.store,
          edit: () => void this.openEditForm(build.name),
          showPalette: (name) => this.nav.showPalette(name),
          showPalettes: () => this.nav.showArea('palettes'),
        }),
      ),
    );
    this.versionsHead.replaceChildren(h('span', { class: 'cap' }, 'Versions'));
    if (build.versions.length > 0) this.versionsHead.append(h('span', { class: 'dim count' }, String(build.versions.length)));

    const rows: Node[] = [];
    const writing = build.writing.filter((n) => !build.versions.some((v) => v.number === n)).sort((a, b) => b - a);
    for (const n of writing) rows.push(writingRow(build.name, n));
    if (build.versions.length === 0 && writing.length === 0) {
      rows.push(
        h(
          'p',
          { class: 'dim vlist-empty' },
          'No Versions yet. Copy the prompt and run it in an agent session started in the tuff-kit folder; the Version shows up here when the Run hands it back.',
        ),
      );
    }
    let detail: HTMLElement | undefined;
    if (selected !== undefined) detail = this.ensureDetail(build, selected, snapshot.dir).element;
    else this.dropDetail();
    for (const version of [...build.versions].reverse()) {
      const ref = { build: build.name, number: version.number };
      const session = this.sessions.get(sessionKey(ref));
      rows.push(
        versionRow({
          build: build.name,
          version,
          latest: version === latest,
          selected: version.number === selected,
          isNew: this.store.isNew(ref),
          feedback: session !== undefined && session.state !== 'loading' && session.state !== 'unreadable' ? session.written : version.hasFeedback,
          unsaved: session?.unsaved === true && session.state !== 'saving' && session.state !== 'pending',
          thumbUrl: this.thumbnails.url(build, version),
          select: () => {
            this.selectVersion(build.name, version.number);
            this.draw();
          },
          open: () => void this.openInViewer(ref),
          studio: () => this.nav.openStudio(ref),
          release: () => openPublication(this.api, ref, () => this.nav.openStudio(ref)),
        }),
      );
      if (version.number === selected && detail !== undefined) rows.push(detail);
    }
    keepFocus(this.versionList, () => reconcile(this.versionList, rows));
    this.updateDetailNotice(build);
    this.applyPendingFocus();
  }

  private drawHead(build: WorkspaceBuild): void {
    const choice = this.choices.get(build.name) ?? 'revise';
    const latest = build.versions.at(-1);
    const latestSession = latest === undefined ? undefined : this.sessions.get(sessionKey({ build: build.name, number: latest.number }));
    const latestHasFeedback =
      latestSession !== undefined && latestSession.state !== 'loading' && latestSession.state !== 'unreadable' ? latestSession.written : (latest?.hasFeedback ?? false);
    const briefIssue =
      build.brief === undefined
        ? 'brief.md can’t be read'
        : build.brief.palette !== '' && this.store.palette(build.brief.palette) === undefined
          ? `its Palette ${build.brief.palette} is missing`
          : undefined;
    const view = promptBlockView({ build, choice, latestHasFeedback, briefIssue, watching: this.watching.get(build.name), formatTime: (ms) => formatClock(ms) });
    const line = this.promptLine(build, view.kind);
    this.head.replaceChildren(
      h('div', { class: 'bhead-title' }, h('div', { class: 'h1' }, build.name), h('div', { class: 'dim bhead-path', title: build.dir }, `${build.dir}/`)),
      promptBlock({
        view,
        choice,
        line,
        copying: this.copying,
        choose: (next) => {
          this.choices.set(build.name, next);
          this.draw();
        },
        copy: () => void this.copyPrompt(build.name),
        stopWatching: () => {
          this.watching.delete(build.name);
          this.draw();
        },
      }),
    );
  }

  private drawPageProblems(build: WorkspaceBuild, snapshot: WorkspaceSnapshot): void {
    const problems = snapshot.problems.filter((p) => p.build === build.name && !(build.briefProblem !== undefined && /[\\/]brief\.md$/.test(p.file)));
    this.pageProblems.hidden = problems.length === 0;
    this.pageProblems.replaceChildren(
      ...problems.map((p) => h('p', {}, h('b', {}, `${p.file.slice(build.dir.length + 1) || p.file}: `), p.message)),
    );
  }

  // --- Versions --------------------------------------------------------------------------------

  private selectedNumber(build: WorkspaceBuild): number | undefined {
    const n = this.selected.get(build.name);
    return n !== undefined && build.versions.some((v) => v.number === n) ? n : undefined;
  }

  /** Selects a Version (the owner is looking at it, so it is no longer new). */
  private selectVersion(build: string, number: number): void {
    const previous = this.selected.get(build);
    if (previous !== undefined && previous !== number) void this.sessions.get(sessionKey({ build, number: previous }))?.flush();
    this.selected.set(build, number);
    this.store.markSeen({ build, number });
  }

  private session(ref: VersionRef): FeedbackSession {
    const key = sessionKey(ref);
    let session = this.sessions.get(key);
    if (session === undefined) {
      session = new FeedbackSession(
        {
          read: () => this.api.readFeedback(ref.build, ref.number),
          write: (text) => this.api.writeFeedback(ref.build, ref.number, text),
        },
        { onChange: () => this.sessionChanged(key) },
      );
      this.sessions.set(key, session);
      void session.load();
    }
    return session;
  }

  private sessionChanged(key: string): void {
    if (this.detail?.key === key) this.detail.box.update();
    // The page shows whether there is Feedback (and unsaved text); draw it again when that changes.
    const session = this.sessions.get(key);
    if (session === undefined) return;
    const mark = `${session.state}|${session.written}|${session.unsaved}`;
    if (this.sessionMarks.get(key) !== mark) {
      this.sessionMarks.set(key, mark);
      this.queueDraw();
    }
  }

  private ensureDetail(build: WorkspaceBuild, number: number, workspace: string): Detail {
    const key = sessionKey({ build: build.name, number });
    if (this.detail?.key === key) return this.detail;
    this.dropDetail();
    const latest = build.versions.at(-1)?.number;
    const editable = latest === number;
    const session = this.session({ build: build.name, number });
    const box = new FeedbackBox({ session, fileName: versionFileName(build.name, number, 'feedback'), editable });
    const notes = new NotesBox(this.api, build.name, number);
    const validation = new ValidationPanel(this.api, { workspace, build: build.name, number }, build.brief);
    const notice = h('div', { class: 'fb-notice', hidden: true });
    const element = h(
      'div',
      { class: 'vdetail', 'data-detail': String(number) },
      validation.element,
      h('div', { class: 'vcol' }, h('div', { class: 'cap' }, `Notes from the Run · ${versionFileName(build.name, number, 'notes')}`), notes.element),
      h('div', { class: 'vcol' }, h('div', { class: 'cap' }, editable ? `Your Feedback on ${versionLabel(number)}` : `Feedback on ${versionLabel(number)}`), notice, box.element),
    );
    this.detail = { key, build: build.name, number, element, validation, notes, box, notice, editable };
    return this.detail;
  }

  private dropDetail(): void {
    const detail = this.detail;
    if (detail === undefined) return;
    this.detail = undefined;
    void this.sessions.get(detail.key)?.flush();
  }

  /** Says where Feedback goes when the selected Version isn't (or is no longer) the latest. */
  private updateDetailNotice(build: WorkspaceBuild): void {
    const detail = this.detail;
    if (detail === undefined || detail.build !== build.name) return;
    const latest = build.versions.at(-1);
    const isLatest = latest?.number === detail.number;
    if (isLatest || latest === undefined) {
      detail.notice.hidden = true;
      detail.notice.replaceChildren();
      return;
    }
    const go = h('button', { type: 'button', class: 'link', 'data-key': 'go-latest' }, detail.editable ? `Go to ${versionLabel(latest.number)}` : `Write Feedback on ${versionLabel(latest.number)}`);
    go.addEventListener('click', () => {
      this.selectVersion(build.name, latest.number);
      this.pendingFocus = { build: build.name, number: latest.number };
      this.draw();
    });
    const text = detail.editable
      ? `${latest.id} arrived while this box was open. What you write here stays on ${versionLabel(detail.number)}; the next Run reads the Feedback on ${versionLabel(latest.number)}. `
      : `Feedback goes on the latest Version, ${versionLabel(latest.number)}: that is what the next Run reads. `;
    const key = `${text}`;
    if (detail.notice.dataset['text'] === key && !detail.notice.hidden) return;
    detail.notice.dataset['text'] = key;
    detail.notice.hidden = false;
    keepFocus(detail.notice, () => detail.notice.replaceChildren(text, go));
  }

  private applyPendingFocus(): void {
    const pending = this.pendingFocus;
    const detail = this.detail;
    if (pending === undefined || !this.visible || this.form !== undefined) return;
    if (pending.build !== this.current && this.current !== undefined) {
      this.pendingFocus = undefined;
      return;
    }
    if (detail === undefined || detail.build !== pending.build || (pending.number !== undefined && detail.number !== pending.number)) {
      // Not there yet (the Workspace may still be read); try on the next draw unless it is gone.
      if (!this.store.busy) this.pendingFocus = undefined;
      return;
    }
    this.pendingFocus = undefined;
    detail.element.scrollIntoView({ block: 'nearest' });
    if (detail.box.textarea !== undefined) detail.box.focus();
    else {
      detail.notice.classList.remove('flash');
      void detail.notice.offsetWidth;
      detail.notice.classList.add('flash');
    }
  }

  private async openInViewer(ref: VersionRef): Promise<void> {
    void this.sessions.get(sessionKey(ref))?.flush();
    await this.nav.openVersion(ref);
  }

  // --- Copy prompt -----------------------------------------------------------------------------

  private promptLine(build: WorkspaceBuild, kind: ReturnType<typeof nextKind>): string | undefined {
    const key = `${build.dir}|${kind}`;
    const line = this.promptLines.get(key);
    if (line !== undefined || this.promptReads.has(key)) return line;
    this.promptReads.add(key);
    void this.api
      .getPrompt(build.name, kind)
      .then((result) => {
        if (result.ok && result.kind === kind) this.promptLines.set(key, result.line);
      })
      .catch((error: unknown) => console.error('tuff-kit: reading the prompt line failed', error))
      .finally(() => {
        this.promptReads.delete(key);
        this.queueDraw();
      });
    return undefined;
  }

  private async copyPrompt(name: string): Promise<void> {
    if (this.copying) return;
    this.copying = true;
    this.draw();
    try {
      // Whatever Feedback is in a box goes to its file first: the Run reads the file.
      const unsaved = [...this.sessions.entries()].filter(([key, s]) => key.startsWith(`${name}/`) && s.unsaved);
      const results = await Promise.all(unsaved.map(async ([key, s]) => ({ key, ok: await s.flush(), session: s })));
      const failed = results.filter((r) => !r.ok);
      if (failed.length > 0) {
        const which = failed.map((r) => versionLabel(Number(r.key.split('/')[1]))).join(', ');
        const why = failed[0]!.session.state === 'conflict' ? 'its file was changed outside the app and you haven’t chosen which text to keep' : (failed[0]!.session.message ?? 'the write failed');
        const go = await this.modal.confirm(
          'Feedback isn’t saved',
          `Your Feedback on ${which} isn’t in its file (${why}). A Run started now won’t see it.`,
          'Copy anyway',
        );
        if (!go) return;
      }
      const build = this.store.build(name);
      if (build === undefined) {
        this.toast.show(`There is no Build named ${name} any more.`);
        return;
      }
      const kind = nextKind(build, this.choices.get(name) ?? 'revise');
      const result = await this.api.copyPrompt(name, kind).catch((error: unknown) => ({ ok: false as const, message: error instanceof Error ? error.message : String(error) }));
      if (!result.ok) {
        this.toast.show(`Can’t copy the prompt: ${result.message}`, { duration: 8000 });
        return;
      }
      this.promptLines.set(`${build.dir}|${result.kind}`, result.line);
      this.watching.set(name, { number: build.nextVersion, kind: result.kind, since: Date.now() });
      // Revise / Fresh take is for this copy only.
      this.choices.delete(name);
      this.toast.show(['Copied: ', code(result.line)], { duration: 6000 });
    } finally {
      this.copying = false;
      this.draw();
    }
  }

  // --- Builds and the form ---------------------------------------------------------------------

  private async chooseBuild(name: string): Promise<void> {
    if (this.form !== undefined) {
      if (!(await this.form.confirmLeave())) return;
      this.closeForm();
    }
    this.showBuild(name);
    this.draw();
  }

  private showBuild(name: string): void {
    if (this.current !== name && this.detail !== undefined && this.detail.build !== name) this.dropDetail();
    this.current = name;
    this.scroller.scrollTop = 0;
  }

  private async openNewForm(palette?: string): Promise<void> {
    if (this.form?.mode.kind === 'new') {
      // Back from Palettes with one chosen: keep what is in the form.
      if (palette !== undefined) this.form.setPalette(palette);
      this.form.focusFirst();
      return;
    }
    if (this.form !== undefined) {
      if (!(await this.form.confirmLeave())) return;
      this.closeForm();
    }
    this.openForm(palette === undefined ? { kind: 'new' } : { kind: 'new', palette });
  }

  private async openEditForm(name: string): Promise<void> {
    const build = this.store.build(name);
    if (build === undefined) return;
    if (this.form !== undefined) {
      if (!(await this.form.confirmLeave())) return;
      this.closeForm();
    }
    this.openForm(build.brief === undefined ? { kind: 'rewrite', build: name, problem: build.briefProblem ?? 'brief.md is missing' } : { kind: 'edit', build: name, brief: build.brief });
  }

  private openForm(mode: FormMode): void {
    void this.flushAll();
    this.dropDetail();
    this.form = new BriefForm(mode, {
      api: this.api,
      store: this.store,
      nav: this.nav,
      toast: this.toast,
      modal: this.modal,
      saved: (build) => {
        this.closeForm();
        this.showBuild(build);
        void this.store.refresh();
        this.draw();
      },
      canceled: () => {
        this.closeForm();
        this.draw();
      },
      reopen: () => {
        this.closeForm();
        if (mode.kind !== 'new') void this.openEditForm(mode.build);
      },
      changed: () => this.queueDraw(),
    });
    if (mode.kind !== 'new') this.current = mode.build;
    this.scroller.scrollTop = 0;
    this.draw();
    if (this.visible) this.form.focusFirst();
    else queueMicrotask(() => this.form?.focusFirst());
  }

  private closeForm(): void {
    this.form?.dispose();
    this.form = undefined;
  }

  // --- Workspace events ------------------------------------------------------------------------

  private handleEvents(events: readonly WorkspaceEvent[]): void {
    for (const event of events) {
      switch (event.type) {
        case 'feedback': {
          if (event.byApp) break;
          void this.sessions.get(sessionKey({ build: event.build, number: event.number }))?.outsideChange();
          break;
        }
        case 'version-added':
          // The store counts an arrival as news even when a read already listed it; the one shown is being looked at.
          if (this.visible && this.form === undefined && this.detail?.build === event.build && this.detail.number === event.version.number) {
            this.store.markSeen({ build: event.build, number: event.version.number });
          }
          break;
        case 'version-removed':
          this.versionRemoved({ build: event.build, number: event.number });
          break;
        case 'notes':
        case 'version-updated':
          if (this.detail?.build === event.build && this.detail.number === event.number) {
            if (event.type === 'notes') void this.detail.notes.reload();
            this.detail.validation.reload(this.store.build(event.build)?.brief);
          }
          break;
        case 'brief':
          if (this.detail?.build === event.build) this.detail.validation.reload(this.store.build(event.build)?.brief);
          if (!event.byApp && this.form?.build === event.build) this.form.briefChangedOutside();
          break;
        case 'build':
          if (event.change === 'removed') {
            this.watching.delete(event.build);
            for (const [key, session] of this.sessions) {
              if (key.startsWith(`${event.build}/`)) this.versionRemoved({ build: event.build, number: Number(key.split('/')[1]) }, session);
            }
          }
          break;
        case 'status':
          // Another Workspace: nothing of the old one applies.
          for (const session of this.sessions.values()) session.dispose();
          this.sessions.clear();
          this.dropDetail();
          this.watching.clear();
          this.promptLines.clear();
          this.selected.clear();
          break;
        default:
          break;
      }
    }
  }

  /** A Version (or its Build) went: its box's unsaved text can't be saved, so hand it to the owner. */
  private versionRemoved(ref: VersionRef, session = this.sessions.get(sessionKey(ref))): void {
    const key = sessionKey(ref);
    if (this.detail?.key === key) this.detail = undefined;
    if (session === undefined) return;
    if (session.unsaved && session.text.trim() !== '') {
      const text = session.text;
      this.toast.show([code(versionId(ref.build, ref.number)), ' was removed with Feedback you hadn’t saved.'], {
        duration: 0,
        actions: [{ label: 'Copy the text', primary: true, run: () => void navigator.clipboard.writeText(text) }],
      });
    }
    session.dispose();
    this.sessions.delete(key);
  }

  // --- Saving everything -----------------------------------------------------------------------

  private async flushAll(): Promise<boolean> {
    const results = await Promise.all([...this.sessions.values()].filter((s) => s.unsaved).map((s) => s.flush()));
    return results.every((ok) => ok);
  }

  /**
   * The window is closing (or reloading). Unsaved Feedback holds it open until it is written; if
   * it can't be, the owner decides.
   */
  private beforeUnload(event: BeforeUnloadEvent): void {
    if (this.closing) return;
    const unsaved = [...this.sessions.values()].filter((s) => s.unsaved);
    if (unsaved.length === 0) return;
    event.preventDefault();
    event.returnValue = '';
    void this.flushAll().then(async (ok) => {
      if (!ok) {
        this.nav.showArea('builds');
        const close = await this.modal.confirm(
          'Feedback isn’t saved',
          'Some Feedback couldn’t be written to its file. Close anyway and lose it, or stay and copy it somewhere safe?',
          'Close without saving',
        );
        if (!close) return;
      }
      this.closing = true;
      window.close();
    });
  }

  private showProblems(): void {
    const problems = this.store.snapshot?.problems ?? [];
    this.modal.open({
      title: `${plural(problems.length, 'problem')} in the Workspace`,
      className: 'builds-problems',
      body: [
        h('p', { class: 'dim' }, 'Files the app found but couldn’t use. Fix them in a text editor; this list updates by itself.'),
        h('ul', { class: 'problem-list' }, ...problems.map((p) => h('li', {}, h('code', { class: 'path' }, p.file), h('div', {}, p.message)))),
      ],
      buttons: [{ label: 'Close', primary: true }],
    });
  }
}

function sessionKey(ref: VersionRef): string {
  return `${ref.build}/${ref.number}`;
}
