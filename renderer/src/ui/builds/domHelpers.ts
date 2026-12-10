/**
 * Small DOM helpers for drawing parts of the area again without taking the owner's place away:
 * focus (by `data-key`) survives a redraw, and a node that is kept is never detached (detaching a
 * focused textarea would blur it and lose the cursor).
 */

/**
 * Makes `parent`'s children exactly `nodes`, in order. Nodes already in `parent` are only moved
 * when they must be; stale ones are removed first, so a single kept node is never moved at all.
 */
export function reconcile(parent: HTMLElement, nodes: readonly Node[]): void {
  const wanted = new Set(nodes);
  for (const child of [...parent.childNodes]) if (!wanted.has(child)) child.remove();
  let cursor = parent.firstChild;
  for (const node of nodes) {
    if (node === cursor) {
      cursor = cursor.nextSibling;
      continue;
    }
    parent.insertBefore(node, cursor);
  }
}

/**
 * Runs `draw`, which replaces what is inside `container`; when the focused element was inside and
 * had a `data-key`, the new element with the same key gets the focus back.
 */
export function keepFocus(container: HTMLElement, draw: () => void): void {
  const active = document.activeElement;
  const key = active instanceof HTMLElement && container.contains(active) ? active.closest<HTMLElement>('[data-key]')?.dataset['key'] : undefined;
  draw();
  if (key === undefined || (document.activeElement !== null && document.activeElement !== document.body && container.contains(document.activeElement))) return;
  const again = container.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
  again?.focus({ preventScroll: true });
}

/** `v003`. */
export function versionLabel(n: number): string {
  return `v${String(n).padStart(3, '0')}`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

const sameDay = (a: Date, b: Date): boolean => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** `Dec 9, 13:15` (with the year when it isn't this one). */
export function formatWhen(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const n = new Date(now);
  const day = d.toLocaleDateString('en-GB', d.getFullYear() === n.getFullYear() ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
  const [dd, mon, year] = day.split(' ');
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return `${mon} ${dd}${year === undefined ? '' : ` ${year}`}, ${time}`;
}

/** `14:02` today, otherwise as `formatWhen`. */
export function formatClock(ms: number, now = Date.now()): string {
  return sameDay(new Date(ms), new Date(now)) ? new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : formatWhen(ms, now);
}
