/**
 * The toast: one short message at the bottom of the window, centred over the area, with optional
 * buttons and a close button. A new message replaces the one showing. It goes away by itself
 * (not while the pointer is on it) unless `duration` is 0.
 *
 *   toast.show('Saved palettes/stone.yaml')
 *   toast.show(['Copied: ', code(line)], { duration: 6000 })
 *   toast.show([newBadge(), code('cottage_v003.litematic'), ' arrived'], { actions: [{ label: 'Open', primary: true, run: open }] })
 */

import { h } from '../dom.ts';
import './toast.css';

export interface ToastAction {
  readonly label: string;
  readonly primary?: boolean;
  /** Runs on click; the toast closes after. */
  readonly run: () => void;
}

export interface ToastOptions {
  /** Milliseconds before it goes; 0 keeps it until closed. Default 4500. */
  readonly duration?: number;
  readonly actions?: readonly ToastAction[];
}

const DEFAULT_DURATION = 4500;
/** After the pointer leaves, at least this long before it goes. */
const LINGER = 2000;

export class Toast {
  private readonly element = h('div', { class: 'toast-bar', role: 'status', 'aria-live': 'polite', hidden: true });
  private timer: number | undefined;
  private duration = DEFAULT_DURATION;
  private hovered = false;

  constructor(host: HTMLElement) {
    host.append(this.element);
    this.element.addEventListener('mouseenter', () => {
      this.hovered = true;
      this.clearTimer();
    });
    this.element.addEventListener('mouseleave', () => {
      this.hovered = false;
      if (!this.element.hidden && this.duration > 0) this.startTimer(LINGER);
    });
  }

  get shown(): boolean {
    return !this.element.hidden;
  }

  /** The text showing (for the harness and tests). */
  get text(): string {
    return this.element.hidden ? '' : (this.element.querySelector('.toast-message')?.textContent ?? '');
  }

  show(message: string | readonly (Node | string)[], options: ToastOptions = {}): void {
    const parts = typeof message === 'string' ? [message] : message;
    const buttons = (options.actions ?? []).map((action) => {
      const button = h('button', { type: 'button', class: action.primary === true ? 'small primary' : 'small' }, action.label);
      button.addEventListener('click', () => {
        this.hide();
        action.run();
      });
      return button;
    });
    const close = h('button', { type: 'button', class: 'quiet small toast-close', title: 'Dismiss', 'aria-label': 'Dismiss' }, '✕');
    close.addEventListener('click', () => this.hide());
    this.element.replaceChildren(h('span', { class: 'toast-message' }, ...parts), ...buttons, close);
    this.element.hidden = false;
    this.duration = options.duration ?? DEFAULT_DURATION;
    this.clearTimer();
    if (this.duration > 0 && !this.hovered) this.startTimer(this.duration);
  }

  hide(): void {
    this.clearTimer();
    this.element.hidden = true;
    this.element.replaceChildren();
  }

  private startTimer(ms: number): void {
    this.clearTimer();
    this.timer = window.setTimeout(() => this.hide(), ms);
  }

  private clearTimer(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }
}

/** A `<code>` span for a file name or command inside a toast. */
export function code(text: string): HTMLElement {
  return h('code', {}, text);
}

/** The small "new" badge (also used on new Versions elsewhere: class `badge-new`). */
export function newBadge(): HTMLElement {
  return h('span', { class: 'badge-new' }, 'new');
}
