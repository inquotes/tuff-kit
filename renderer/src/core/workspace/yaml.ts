/** Shared YAML reading and writing for the Workspace's files. */
import { isMap, isScalar, parseDocument, parse as parseYaml, type Document } from 'yaml';

/** A Workspace file that can't be read. The message starts with the file. */
export class WorkspaceFileError extends Error {
  override name = 'WorkspaceFileError';
  readonly file: string;
  readonly problem: string;
  constructor(file: string, problem: string) {
    super(`${file}: ${problem}`);
    this.file = file;
    this.problem = problem;
  }
}

/**
 * Parses a YAML mapping. `lineOffset` shifts reported line numbers (for frontmatter,
 * which starts below the file's first line).
 */
export function parseMapping(text: string, file: string, lineOffset = 0): { data: Record<string, unknown>; doc: Document } {
  const doc = parseDocument(text, { prettyErrors: false, uniqueKeys: true });
  const error = doc.errors[0];
  if (error) {
    const offset = Math.min(error.pos[0], text.length);
    const line = text.slice(0, offset).split('\n').length + lineOffset;
    const where = `line ${line}: `;
    throw new WorkspaceFileError(file, `${where}invalid YAML (${error.message.split('\n')[0]})`);
  }
  if (doc.contents !== null && !isMap(doc.contents)) throw new WorkspaceFileError(file, 'expected fields like "name: …", found something else');
  const data = (doc.toJS() ?? {}) as Record<string, unknown>;
  return { data, doc };
}

/** The text a scalar was written as (`26.10` stays "26.10", not the number 26.1). */
export function sourceOf(doc: Document, key: string): string | undefined {
  const node = isMap(doc.contents) ? doc.contents.get(key, true) : undefined;
  return isScalar(node) && typeof node.source === 'string' ? node.source : undefined;
}

export function checkKeys(data: Record<string, unknown>, known: readonly string[], file: string): void {
  const unknown = Object.keys(data).filter((k) => !known.includes(k));
  if (unknown.length > 0) {
    throw new WorkspaceFileError(file, `unknown field${unknown.length > 1 ? 's' : ''} ${unknown.map((k) => `"${k}"`).join(', ')} (known: ${known.join(', ')})`);
  }
}

/** A string as a YAML scalar: plain when it reads back as the same string, else double-quoted. */
export function scalar(value: string, inFlowList = false): string {
  const plain =
    value !== '' &&
    !/[\n\r\t#]/.test(value) &&
    value === value.trim() &&
    !(inFlowList && /[,[\]{}]/.test(value)) &&
    readsBackAs(inFlowList ? `[${value}]` : value, inFlowList ? [value] : value);
  return plain ? value : JSON.stringify(value);
}

function readsBackAs(text: string, expected: unknown): boolean {
  try {
    const got: unknown = parseYaml(`v: ${text}`);
    return JSON.stringify(got) === JSON.stringify({ v: expected });
  } catch {
    return false;
  }
}

/** `[a, b, "c d"]`. */
export function flowList(values: readonly string[]): string {
  return `[${values.map((v) => scalar(v, true)).join(', ')}]`;
}
