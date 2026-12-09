import type { ContentInfo } from './content/buildContent.ts';
import type { Elements } from './dom.ts';

export function showContentInfo(el: Elements, info: ContentInfo | undefined): void {
  el.statusName.textContent = info?.name ?? 'No Schematic';
  el.statusSize.textContent = info?.size === undefined ? '' : info.size.join(' × ');
  el.statusBlocks.textContent =
    info?.blockCount === undefined ? '' : `${info.blockCount.toLocaleString()} block${info.blockCount === 1 ? '' : 's'}`;
  document.title = info === undefined ? 'tuff-kit' : `${info.name} — tuff-kit`;
}

/**
 * The warning count in the status bar and on the Warnings heading: one number, from one list
 * (`warningLines`). The status bar shows it only while a Schematic is open.
 */
export function showWarningCount(el: Elements, lines: readonly string[], hasContent: boolean): void {
  const count = lines.length;
  el.warningsCount.textContent = count === 0 ? '' : String(count);
  el.statusWarnings.textContent = hasContent ? `${count} warning${count === 1 ? '' : 's'}` : '';
  el.statusWarnings.hidden = !hasContent;
  el.statusWarnings.classList.toggle('has-warnings', count > 0);
  el.statusWarnings.title = hasContent ? [...lines.slice(0, 8), '', 'Click to show the load report'].join('\n').trim() : '';
}

export function showGameFilesStatus(el: Elements, text: string, isError: boolean, detail = ''): void {
  el.statusGameFiles.textContent = text;
  el.statusGameFiles.classList.toggle('error', isError);
  el.statusGameFiles.title = detail;
}
