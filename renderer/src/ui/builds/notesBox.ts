/**
 * The notes a Run wrote beside a Version (`cottage_v002.notes.md`), read when shown and again
 * when the file changes. Notes may arrive after the Version, or never; both are said plainly.
 */

import type { TuffkitApi } from '../../preload/api.ts';
import { versionFileName } from '../../core/workspace/names.ts';
import { h } from '../dom.ts';
import { markdownToDom, parseMarkdown } from './markdown.ts';

export class NotesBox {
  readonly element = h('div', { class: 'notes', tabindex: '0', 'aria-label': 'Notes from the Run' });
  private generation = 0;
  private reading = 0;
  private lastText: string | undefined | null = null;

  constructor(
    private readonly api: Pick<TuffkitApi, 'readNotes'>,
    private readonly build: string,
    private readonly number: number,
  ) {
    this.element.replaceChildren(h('p', { class: 'dim' }, 'Reading the notes…'));
    void this.reload();
  }

  get busy(): boolean {
    return this.reading > 0;
  }

  /** Reads the notes again (the file was written, changed or removed). */
  async reload(): Promise<void> {
    const generation = ++this.generation;
    this.reading++;
    try {
      const read = await this.api.readNotes(this.build, this.number).catch((error: unknown) => ({ ok: false as const, message: error instanceof Error ? error.message : String(error) }));
      if (generation !== this.generation) return;
      if (!read.ok) {
        this.lastText = null;
        this.element.replaceChildren(h('p', { class: 'error' }, `Can’t read ${versionFileName(this.build, this.number, 'notes')}: ${read.message}`));
        return;
      }
      if (read.text === this.lastText) return;
      this.lastText = read.text;
      if (read.text === undefined || read.text.trim() === '') {
        this.element.classList.add('empty');
        this.element.replaceChildren(
          h(
            'p',
            { class: 'dim' },
            read.text === undefined
              ? `No notes from the Run (yet). A Run writes ${versionFileName(this.build, this.number, 'notes')} beside the Version; they show here when it does.`
              : 'The notes file is empty.',
          ),
        );
        return;
      }
      this.element.classList.remove('empty');
      this.element.replaceChildren(markdownToDom(parseMarkdown(read.text)));
    } finally {
      this.reading--;
    }
  }
}
