/**
 * The Feedback box of one Version: a textarea that saves as you type (through a
 * `FeedbackSession`) on the latest Version, or the Feedback as text on an earlier one. It only
 * ever writes the textarea's value when the session's text changed from outside (a reload, an
 * outside edit taken, a conflict settled), so the cursor stays where the owner left it.
 */

import { h } from '../dom.ts';
import type { FeedbackSession } from './feedbackSession.ts';
import { formatClock } from './domHelpers.ts';

export interface FeedbackBoxOptions {
  readonly session: FeedbackSession;
  /** `cottage_v002.feedback.md`. */
  readonly fileName: string;
  readonly editable: boolean;
}

const PLACEHOLDER = 'What should the next Run change? e.g. roof too flat, base too light, door on the wrong side…';

export class FeedbackBox {
  readonly element: HTMLElement;
  readonly textarea: HTMLTextAreaElement | undefined;
  private readonly readOnlyText: HTMLElement | undefined;
  private readonly status = h('div', { class: 'fb-state', 'aria-live': 'polite' });
  private readonly conflict = h('div', { class: 'fb-conflict', role: 'alert', hidden: true });
  private shownRevision = -1;
  private shownConflict: string | undefined;

  constructor(private readonly options: FeedbackBoxOptions) {
    const { session } = options;
    if (options.editable) {
      this.textarea = h('textarea', { rows: '9', placeholder: PLACEHOLDER, spellcheck: 'true', 'aria-label': 'Feedback', 'data-key': 'feedback' });
      this.textarea.addEventListener('input', () => session.input(this.textarea!.value));
      // Leaving the box saves at once.
      this.textarea.addEventListener('blur', () => void session.flush());
      this.element = h('div', { class: 'fb-box' }, this.conflict, this.textarea, this.status);
    } else {
      this.readOnlyText = h('div', { class: 'fb-readonly' });
      this.element = h('div', { class: 'fb-box' }, this.conflict, this.readOnlyText, this.status);
    }
    this.update();
  }

  /** Shows the session's state (call on every session change). */
  update(): void {
    const { session, fileName } = this.options;
    const loading = session.state === 'loading';
    if (this.textarea !== undefined) {
      this.textarea.disabled = loading || session.state === 'unreadable';
      if (session.revision !== this.shownRevision) {
        this.shownRevision = session.revision;
        if (this.textarea.value !== session.text) {
          const focused = document.activeElement === this.textarea;
          const { selectionStart, selectionEnd } = this.textarea;
          this.textarea.value = session.text;
          if (focused) this.textarea.setSelectionRange(Math.min(selectionStart, session.text.length), Math.min(selectionEnd, session.text.length));
        }
      }
    } else if (this.readOnlyText !== undefined && session.revision !== this.shownRevision) {
      this.shownRevision = session.revision;
      const empty = session.text.trim() === '';
      this.readOnlyText.classList.toggle('empty', empty);
      this.readOnlyText.textContent = loading ? '' : empty ? 'No Feedback was written on this Version.' : session.text;
    }
    this.drawConflict();
    this.drawStatus(fileName);
  }

  focus(): void {
    if (this.textarea === undefined || this.textarea.disabled) return;
    this.textarea.focus();
    const end = this.textarea.value.length;
    this.textarea.setSelectionRange(end, end);
  }

  private drawStatus(fileName: string): void {
    const { session } = this.options;
    this.status.className = 'fb-state';
    if (this.textarea === undefined) {
      this.status.replaceChildren(session.state === 'unreadable' ? `Can’t read ${fileName}: ${session.message ?? ''}` : fileName);
      return;
    }
    switch (session.state) {
      case 'loading':
        this.status.replaceChildren(`Reading ${fileName}…`);
        return;
      case 'unreadable': {
        this.status.classList.add('error');
        const retry = h('button', { type: 'button', class: 'link', 'data-key': 'fb-reload' }, 'Try again');
        retry.addEventListener('click', () => void session.load());
        this.status.replaceChildren(`Can’t read ${fileName}, so the box is locked to keep it safe: ${session.message ?? ''} `, retry);
        return;
      }
      case 'pending':
      case 'saving':
        this.status.replaceChildren(`Saving to ${fileName}…`);
        return;
      case 'failed': {
        this.status.classList.add('error');
        const retry = h('button', { type: 'button', class: 'link', 'data-key': 'fb-retry' }, 'Try now');
        retry.addEventListener('click', () => void session.flush());
        this.status.replaceChildren(`Not saved yet: ${session.message ?? 'the write failed'}. Your text is kept and tried again by itself. `, retry);
        return;
      }
      case 'conflict':
        this.status.classList.add('warn');
        this.status.replaceChildren('Not saving until you choose above.');
        return;
      case 'saved': {
        const at = session.savedAt;
        this.status.replaceChildren(at === undefined ? `Saved to ${fileName} as you type` : `Saved to ${fileName} · ${formatClock(at)}`);
        return;
      }
    }
  }

  private drawConflict(): void {
    const { session, fileName } = this.options;
    const theirs = session.state === 'conflict' ? (session.theirs ?? '') : undefined;
    if (theirs === this.shownConflict) return;
    this.shownConflict = theirs;
    this.conflict.hidden = theirs === undefined;
    if (theirs === undefined) {
      this.conflict.replaceChildren();
      return;
    }
    const mine = h('button', { type: 'button', class: 'small', 'data-key': 'fb-keep-mine' }, 'Keep mine');
    const file = h('button', { type: 'button', class: 'small', 'data-key': 'fb-use-file' }, 'Use the file’s text');
    mine.title = `Write what is in the box over ${fileName}`;
    file.title = 'Replace what is in the box with the file’s text (yours is lost)';
    mine.addEventListener('click', () => void session.resolve('mine'));
    file.addEventListener('click', () => void session.resolve('theirs'));
    const shown = h('details', {}, h('summary', {}, 'What the file says now'), h('pre', { class: 'fb-theirs' }, theirs === '' ? '(the file is empty or was removed)' : theirs));
    this.conflict.replaceChildren(
      h('p', {}, h('b', {}, `${fileName} changed outside the app`), ' while you had unsaved text here. Nothing is overwritten until you choose.'),
      shown,
      h('div', { class: 'fb-conflict-buttons' }, mine, file),
    );
  }
}
