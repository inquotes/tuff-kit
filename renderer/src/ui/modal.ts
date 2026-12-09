/**
 * The one modal dialog: a native <dialog> filled with a title, a body and buttons. Escape and
 * the Cancel button close it; only one is open at a time.
 */

import { h } from './dom.ts';

export interface ModalButton {
  readonly label: string;
  readonly primary?: boolean;
  /** Return false to keep the dialog open (e.g. after showing an error). */
  readonly action?: () => boolean | void | Promise<boolean | void>;
}

export interface ModalOptions {
  readonly title: string;
  readonly body: (Node | string)[];
  readonly buttons: readonly ModalButton[];
  readonly className?: string;
  readonly onClose?: () => void;
}

export class Modal {
  private onClose: (() => void) | undefined;

  constructor(private readonly dialog: HTMLDialogElement) {
    dialog.addEventListener('close', () => {
      const done = this.onClose;
      this.onClose = undefined;
      dialog.replaceChildren();
      done?.();
    });
    // Enter in a text field presses the primary button.
    dialog.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && event.target instanceof HTMLInputElement && event.target.type !== 'checkbox') {
        event.preventDefault();
        dialog.querySelector<HTMLButtonElement>('button.primary')?.click();
      }
    });
  }

  get isOpen(): boolean {
    return this.dialog.open;
  }

  open(options: ModalOptions): void {
    if (this.dialog.open) this.dialog.close();
    this.dialog.className = `modal ${options.className ?? ''}`.trim();
    const buttons = options.buttons.map((b) => {
      const button = h('button', { type: 'button', class: b.primary ? 'primary' : undefined }, b.label);
      button.addEventListener('click', async () => {
        if (b.action === undefined) return this.close();
        button.disabled = true;
        try {
          const keep = (await b.action()) === false;
          if (!keep) this.close();
        } finally {
          button.disabled = false;
        }
      });
      return button;
    });
    this.dialog.replaceChildren(h('h2', {}, options.title), h('div', { class: 'modal-body' }, ...options.body), h('div', { class: 'modal-buttons' }, ...buttons));
    this.onClose = options.onClose;
    this.dialog.showModal();
    const first = this.dialog.querySelector<HTMLElement>('input, select, button.primary');
    first?.focus();
    if (first instanceof HTMLInputElement && first.type === 'text') first.select();
  }

  close(): void {
    if (this.dialog.open) this.dialog.close();
  }

  /** A one-line message with an OK button. */
  message(title: string, ...lines: string[]): void {
    this.open({ title, body: lines.map((l) => h('p', {}, l)), buttons: [{ label: 'OK', primary: true }] });
  }

  /** Resolves with true when confirmed. */
  confirm(title: string, text: string, confirmLabel: string): Promise<boolean> {
    return new Promise((resolve) => {
      let answer = false;
      this.open({
        title,
        body: [h('p', {}, text)],
        buttons: [{ label: 'Cancel' }, { label: confirmLabel, primary: true, action: () => void (answer = true) }],
        onClose: () => resolve(answer),
      });
    });
  }

  /** Asks for a name; `check` returns an error message to keep asking. Resolves undefined on cancel. */
  prompt(title: string, label: string, initial: string, confirmLabel: string, check: (value: string) => string | undefined | Promise<string | undefined>): Promise<string | undefined> {
    return new Promise((resolve) => {
      let answer: string | undefined;
      const input = h('input', { type: 'text', value: initial, spellcheck: 'false', maxlength: '80' });
      const error = h('p', { class: 'field-error', role: 'alert' });
      this.open({
        title,
        body: [h('label', { class: 'field' }, h('span', {}, label), input), error],
        buttons: [
          { label: 'Cancel' },
          {
            label: confirmLabel,
            primary: true,
            action: async () => {
              const problem = await check(input.value);
              if (problem !== undefined) {
                error.textContent = problem;
                input.focus();
                return false;
              }
              answer = input.value.trim();
              return true;
            },
          },
        ],
        onClose: () => resolve(answer),
      });
    });
  }
}
