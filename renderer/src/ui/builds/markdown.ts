/**
 * The Markdown a Run writes in its notes, shown readably and safely. `parseMarkdown` turns text
 * into a small tree (pure, tested); `markdownToDom` builds elements from it with `createElement`
 * and text nodes only, so nothing in the notes is ever parsed as HTML: a `<script>` in the notes
 * is shown as the characters `<script>`.
 *
 * Covers what agents write in notes: headings, paragraphs, bullet and numbered lists (nested by
 * indent, task boxes), fenced and indented code, block quotes, rules, pipe tables, and inline
 * code, bold, italic, strike, links and images. Links are shown as text with the address on hover,
 * never followed; images are named, never loaded.
 */

export type Inline =
  | { readonly t: 'text'; readonly v: string }
  | { readonly t: 'code'; readonly v: string }
  | { readonly t: 'strong'; readonly c: readonly Inline[] }
  | { readonly t: 'em'; readonly c: readonly Inline[] }
  | { readonly t: 'del'; readonly c: readonly Inline[] }
  | { readonly t: 'link'; readonly c: readonly Inline[]; readonly href: string }
  | { readonly t: 'image'; readonly alt: string; readonly src: string }
  | { readonly t: 'br' };

export interface ListItem {
  readonly c: readonly Inline[];
  /** `- [ ]` / `- [x]`. */
  readonly task?: 'open' | 'done';
  readonly children: readonly Block[];
}

export type Block =
  | { readonly t: 'heading'; readonly level: number; readonly c: readonly Inline[] }
  | { readonly t: 'para'; readonly c: readonly Inline[] }
  | { readonly t: 'list'; readonly ordered: boolean; readonly start: number; readonly items: readonly ListItem[] }
  | { readonly t: 'code'; readonly lang: string; readonly text: string }
  | { readonly t: 'quote'; readonly blocks: readonly Block[] }
  | { readonly t: 'rule' }
  | { readonly t: 'table'; readonly head: readonly (readonly Inline[])[]; readonly rows: readonly (readonly (readonly Inline[])[])[] };

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)/;
const HEADING = /^ {0,3}(#{1,6})(?:\s+(.*?))?\s*#*\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const BULLET = /^( *)([-*+])\s+(.*)$/;
const ORDERED = /^( *)(\d{1,9})[.)]\s+(.*)$/;
const QUOTE = /^ {0,3}>\s?(.*)$/;
/** A whole line that is one HTML comment: a note to whoever edits the file (`make-version` writes some), not text to show. */
const COMMENT_LINE = /^\s*<!--.*-->\s*$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
/** Notes longer than this are cut (with a line saying so) rather than slowing the window. */
export const MAX_NOTES_CHARS = 200_000;

export function parseMarkdown(text: string): Block[] {
  const cut = text.length > MAX_NOTES_CHARS;
  const lines = (cut ? text.slice(0, MAX_NOTES_CHARS) : text).replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n');
  const blocks = parseBlocks(lines);
  if (cut) blocks.push({ t: 'para', c: [{ t: 'em', c: [{ t: 'text', v: `(cut here: the notes go on for ${text.length.toLocaleString('en')} characters)` }] }] });
  return blocks;
}

function parseBlocks(lines: readonly string[]): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  let para: string[] = [];
  const endPara = (): void => {
    if (para.length > 0) blocks.push({ t: 'para', c: parseInline(para.join('\n')) });
    para = [];
  };
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.trim() === '' || COMMENT_LINE.test(line)) {
      endPara();
      i++;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence) {
      endPara();
      const marker = fence[1]!;
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trimStart().startsWith(marker)) body.push(lines[i++]!);
      i++; // the closing fence (or the end)
      blocks.push({ t: 'code', lang: fence[2] ?? '', text: body.join('\n') });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      endPara();
      blocks.push({ t: 'heading', level: heading[1]!.length, c: parseInline(heading[2] ?? '') });
      i++;
      continue;
    }
    // A paragraph line followed by === or --- is a heading.
    if (para.length > 0 && /^ {0,3}(=+|-+)\s*$/.test(line)) {
      const level = line.trim().startsWith('=') ? 1 : 2;
      blocks.push({ t: 'heading', level, c: parseInline(para.join(' ')) });
      para = [];
      i++;
      continue;
    }
    if (RULE.test(line)) {
      endPara();
      blocks.push({ t: 'rule' });
      i++;
      continue;
    }
    if (QUOTE.test(line)) {
      endPara();
      const inner: string[] = [];
      while (i < lines.length && lines[i]!.trim() !== '') {
        const m = QUOTE.exec(lines[i]!);
        inner.push(m ? m[1]! : lines[i]!);
        i++;
      }
      blocks.push({ t: 'quote', blocks: parseBlocks(inner) });
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]!) && lines[i + 1]!.includes('-')) {
      endPara();
      const head = splitRow(line);
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && lines[i]!.includes('|') && lines[i]!.trim() !== '') rows.push(splitRow(lines[i++]!));
      blocks.push({ t: 'table', head, rows });
      continue;
    }
    if (BULLET.test(line) || (ORDERED.test(line) && (para.length === 0 || /^ *1[.)]/.test(line)))) {
      endPara();
      const [list, next] = parseList(lines, i);
      blocks.push(list);
      i = next;
      continue;
    }
    if (para.length === 0 && /^ {4,}\S/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && (/^ {4,}/.test(lines[i]!) || (lines[i]!.trim() === '' && /^ {4,}\S/.test(lines[i + 1] ?? '')))) body.push(lines[i++]!.slice(4));
      blocks.push({ t: 'code', lang: '', text: body.join('\n') });
      continue;
    }
    para.push(line.trim());
    i++;
  }
  endPara();
  return blocks;
}

function itemMatch(line: string): { indent: number; ordered: boolean; number: number; rest: string } | undefined {
  const b = BULLET.exec(line);
  if (b) return { indent: b[1]!.length, ordered: false, number: 0, rest: b[3]! };
  const o = ORDERED.exec(line);
  if (o) return { indent: o[1]!.length, ordered: true, number: Number(o[2]), rest: o[3]! };
  return undefined;
}

/** A list starting at `start`; returns it and the index after it. */
function parseList(lines: readonly string[], start: number): [Block, number] {
  const first = itemMatch(lines[start]!)!;
  const base = first.indent;
  const items: ListItem[] = [];
  let i = start;
  while (i < lines.length) {
    const m = itemMatch(lines[i]!);
    // Anything but another item of this list (same indent, same kind) ends it.
    if (!m || m.indent !== base || m.ordered !== first.ordered) break;
    // The item's own text, then any lines indented under it.
    const text: string[] = [m.rest];
    const under: string[] = [];
    i++;
    while (i < lines.length) {
      const line = lines[i]!;
      if (line.trim() === '') {
        // A blank line ends the list unless more of it follows, indented or as another item.
        const next = lines[i + 1];
        const nextItem = next === undefined ? undefined : itemMatch(next);
        if (next !== undefined && (/^\s+\S/.test(next) && leadingSpaces(next) > base) && !(nextItem && nextItem.indent <= base)) {
          under.push('');
          i++;
          continue;
        }
        break;
      }
      const nested = itemMatch(line);
      if (nested && nested.indent <= base) break;
      if (leadingSpaces(line) > base) {
        if (under.length === 0 && !nested) text.push(line.trim());
        else under.push(line.slice(Math.min(leadingSpaces(line), base + 2)));
        i++;
        continue;
      }
      // A lazy continuation of the item's text.
      if (under.length === 0 && !nested) {
        text.push(line.trim());
        i++;
        continue;
      }
      break;
    }
    let own = text.join('\n');
    let task: 'open' | 'done' | undefined;
    const box = /^\[([ xX])\]\s+/.exec(own);
    if (box) {
      task = box[1] === ' ' ? 'open' : 'done';
      own = own.slice(box[0].length);
    }
    items.push({ c: parseInline(own), children: parseBlocks(dedent(under)), ...(task === undefined ? {} : { task }) });
    while (i < lines.length && lines[i]!.trim() === '' && itemMatch(lines[i + 1] ?? '')?.indent === base) i++;
  }
  return [{ t: 'list', ordered: first.ordered, start: first.number, items }, i];
}

function leadingSpaces(line: string): number {
  return line.length - line.trimStart().length;
}

function dedent(lines: readonly string[]): string[] {
  const indents = lines.filter((l) => l.trim() !== '').map(leadingSpaces);
  const min = indents.length === 0 ? 0 : Math.min(...indents);
  return lines.map((l) => l.slice(Math.min(min, leadingSpaces(l))));
}

function splitRow(line: string): Inline[][] {
  let t = line.trim();
  if (t.startsWith('|')) t = t.slice(1);
  if (t.endsWith('|') && !t.endsWith('\\|')) t = t.slice(0, -1);
  const cells: string[] = [];
  let cell = '';
  for (let k = 0; k < t.length; k++) {
    const ch = t[k]!;
    if (ch === '\\' && t[k + 1] === '|') {
      cell += '|';
      k++;
    } else if (ch === '|') {
      cells.push(cell);
      cell = '';
    } else cell += ch;
  }
  cells.push(cell);
  return cells.map((c) => parseInline(c.trim()));
}

// --- Inline ----------------------------------------------------------------------------------

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let buffer = '';
  const flush = (): void => {
    if (buffer !== '') out.push({ t: 'text', v: buffer });
    buffer = '';
  };
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    // Backslash escapes; a backslash at a line end is a line break.
    if (ch === '\\' && i + 1 < text.length) {
      const next = text[i + 1]!;
      if (next === '\n') {
        flush();
        out.push({ t: 'br' });
        i += 2;
        continue;
      }
      if (/[\\`*_{}[\]()#+\-.!|~<>]/.test(next)) {
        buffer += next;
        i += 2;
        continue;
      }
    }
    if (ch === '`') {
      const run = /^`+/.exec(text.slice(i))![0];
      const close = text.indexOf(run, i + run.length);
      if (close > 0) {
        flush();
        let code = text.slice(i + run.length, close).replace(/\n/g, ' ');
        if (code.startsWith(' ') && code.endsWith(' ') && code.trim() !== '') code = code.slice(1, -1);
        out.push({ t: 'code', v: code });
        i = close + run.length;
        continue;
      }
      buffer += run;
      i += run.length;
      continue;
    }
    if (ch === '!' && text[i + 1] === '[') {
      const link = linkAt(text, i + 1);
      if (link) {
        flush();
        out.push({ t: 'image', alt: link.label, src: link.href });
        i = link.end;
        continue;
      }
    }
    if (ch === '[') {
      const link = linkAt(text, i);
      if (link) {
        flush();
        out.push({ t: 'link', c: parseInline(link.label), href: link.href });
        i = link.end;
        continue;
      }
    }
    if (ch === '*' || ch === '_' || ch === '~') {
      const span = emphasisAt(text, i);
      if (span) {
        flush();
        out.push(span.node);
        i = span.end;
        continue;
      }
    }
    if (ch === '\n') {
      // Two spaces before a line end make a break; otherwise a soft break is a space.
      if (buffer.endsWith('  ')) {
        buffer = buffer.trimEnd();
        flush();
        out.push({ t: 'br' });
      } else buffer = `${buffer.trimEnd()} `;
      i++;
      continue;
    }
    buffer += ch;
    i++;
  }
  flush();
  return out;
}

function linkAt(text: string, open: number): { label: string; href: string; end: number } | undefined {
  let depth = 0;
  let k = open;
  for (; k < text.length; k++) {
    if (text[k] === '\\') {
      k++;
      continue;
    }
    if (text[k] === '[') depth++;
    else if (text[k] === ']' && --depth === 0) break;
  }
  if (k >= text.length || text[k + 1] !== '(') return undefined;
  const close = text.indexOf(')', k + 2);
  if (close < 0) return undefined;
  const target = text.slice(k + 2, close).trim();
  const href = target.split(/\s+/)[0]!.replace(/^<|>$/g, '');
  return { label: text.slice(open + 1, k), href, end: close + 1 };
}

function emphasisAt(text: string, i: number): { node: Inline; end: number } | undefined {
  const ch = text[i]!;
  const run = ch === '~' ? (text.startsWith('~~', i) ? '~~' : undefined) : text.startsWith(ch + ch, i) ? ch + ch : ch;
  if (run === undefined) return undefined;
  const after = text[i + run.length];
  if (after === undefined || /\s/.test(after)) return undefined;
  // `_` only opens and closes at word edges, so snake_case and cottage_v002 stay as they are.
  if (ch === '_' && i > 0 && /[\p{L}\p{N}]/u.test(text[i - 1]!)) return undefined;
  let k = i + run.length;
  while (k < text.length) {
    const close = text.indexOf(run, k);
    if (close < 0) return undefined;
    const before = text[close - 1]!;
    const following = text[close + run.length];
    const okEdge = !/\s/.test(before) && (ch !== '_' || following === undefined || !/[\p{L}\p{N}]/u.test(following));
    // For a single `*`, skip a `**` inside (it belongs to a bold span).
    const doubled = run.length === 1 && text[close + 1] === ch && ch !== '~';
    if (okEdge && close > i + run.length && !doubled) {
      const inner = parseInline(text.slice(i + run.length, close));
      const node: Inline = ch === '~' ? { t: 'del', c: inner } : run.length === 2 ? { t: 'strong', c: inner } : { t: 'em', c: inner };
      return { node, end: close + run.length };
    }
    k = close + (doubled ? 2 : run.length);
  }
  return undefined;
}

// --- DOM -------------------------------------------------------------------------------------

/** Elements for the tree, made with `createElement` and text nodes only. */
export function markdownToDom(blocks: readonly Block[], doc: Document = document): DocumentFragment {
  const fragment = doc.createDocumentFragment();
  for (const block of blocks) fragment.append(blockNode(block, doc));
  return fragment;
}

function el<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, children: readonly Node[] = [], className?: string): HTMLElementTagNameMap[K] {
  const e = doc.createElement(tag);
  if (className !== undefined) e.className = className;
  e.append(...children);
  return e;
}

function inlineNodes(inlines: readonly Inline[], doc: Document): Node[] {
  return inlines.map((n): Node => {
    switch (n.t) {
      case 'text':
        return doc.createTextNode(n.v);
      case 'code':
        return el(doc, 'code', [doc.createTextNode(n.v)]);
      case 'strong':
        return el(doc, 'strong', inlineNodes(n.c, doc));
      case 'em':
        return el(doc, 'em', inlineNodes(n.c, doc));
      case 'del':
        return el(doc, 'del', inlineNodes(n.c, doc));
      case 'br':
        return doc.createElement('br');
      case 'link': {
        const span = el(doc, 'span', inlineNodes(n.c, doc), 'md-link');
        span.title = n.href;
        return span;
      }
      case 'image': {
        const span = el(doc, 'span', [doc.createTextNode(`[picture${n.alt === '' ? '' : `: ${n.alt}`}]`)], 'md-image');
        span.title = n.src;
        return span;
      }
    }
  });
}

function blockNode(block: Block, doc: Document): Node {
  switch (block.t) {
    case 'heading': {
      const tag = (['h3', 'h3', 'h4', 'h5', 'h6', 'h6'] as const)[block.level - 1] ?? 'h6';
      return el(doc, tag, inlineNodes(block.c, doc));
    }
    case 'para':
      return el(doc, 'p', inlineNodes(block.c, doc));
    case 'rule':
      return doc.createElement('hr');
    case 'code': {
      const pre = el(doc, 'pre', [el(doc, 'code', [doc.createTextNode(block.text)])]);
      return pre;
    }
    case 'quote':
      return el(doc, 'blockquote', [markdownToDom(block.blocks, doc)]);
    case 'list': {
      const list = block.ordered ? el(doc, 'ol') : el(doc, 'ul');
      if (block.ordered && block.start !== 1) list.setAttribute('start', String(block.start));
      for (const item of block.items) {
        const li = el(doc, 'li');
        if (item.task !== undefined) {
          li.className = 'md-task';
          li.append(el(doc, 'span', [doc.createTextNode(item.task === 'done' ? '☑ ' : '☐ ')], 'md-box'));
        }
        li.append(...inlineNodes(item.c, doc));
        if (item.children.length > 0) li.append(markdownToDom(item.children, doc));
        list.append(li);
      }
      return list;
    }
    case 'table': {
      const head = el(doc, 'thead', [el(doc, 'tr', block.head.map((c) => el(doc, 'th', inlineNodes(c, doc))))]);
      const body = el(
        doc,
        'tbody',
        block.rows.map((row) => el(doc, 'tr', row.map((c) => el(doc, 'td', inlineNodes(c, doc))))),
      );
      return el(doc, 'div', [el(doc, 'table', [head, body])], 'md-table');
    }
  }
}
