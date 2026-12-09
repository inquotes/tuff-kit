/**
 * A short, readable summary of a block entity's saved data for the Block section: a sign's text,
 * a container's contents, a head's owner… never a raw NBT dump. Plain data in, lines out.
 */

import { flattenComponent, parseStoredComponent } from '../builtin/textComponent.ts';
import { readSignText, type SignSide } from '../builtin/signText.ts';
import type { NbtCompound, NbtValue } from '../types.ts';
import { isCompound } from '../nbt/index.ts';

export interface SummaryLine {
  /** Short label (`Front`, `Contents`); empty for a continuation line. */
  readonly label: string;
  readonly text: string;
}

const MAX_ITEM_KINDS = 6;

/** Lines describing a block entity's data; empty when there is nothing worth showing. */
export function summarizeBlockEntity(blockName: string, nbt: NbtCompound): SummaryLine[] {
  const lines: SummaryLine[] = [];
  const name = componentText(nbt['CustomName']);
  if (name !== '') lines.push({ label: 'Name', text: name });

  if (/_sign$/.test(blockName) || 'front_text' in nbt || 'Text1' in nbt) {
    const text = readSignText(nbt);
    const front = signLines(text.front);
    const back = signLines(text.back);
    if (front !== undefined) lines.push({ label: 'Front', text: front });
    if (back !== undefined) lines.push({ label: 'Back', text: back });
    if (front === undefined && back === undefined) lines.push({ label: 'Text', text: '(blank)' });
  }

  const items = readItems(nbt);
  if (items !== undefined) lines.push(...itemLines(items));

  const record = itemOf(nbt['RecordItem']) ?? (blockName.endsWith('jukebox') ? itemOf(nbt['item']) : undefined);
  if (record !== undefined) lines.push({ label: 'Disc', text: itemName(record.id) });

  const book = itemOf(nbt['Book']);
  if (book !== undefined) lines.push({ label: 'Book', text: itemName(book.id) + pageText(nbt['Page']) });

  const owner = headOwner(nbt);
  if (owner !== undefined) lines.push({ label: 'Owner', text: owner });

  const spawner = spawnerEntity(nbt);
  if (spawner !== undefined) lines.push({ label: 'Spawns', text: itemName(spawner) });

  const bees = nbt['bees'] ?? nbt['Bees'];
  if (Array.isArray(bees)) lines.push({ label: 'Bees', text: String(bees.length) });

  const patterns = nbt['patterns'] ?? nbt['Patterns'];
  if (Array.isArray(patterns) && patterns.length > 0) lines.push({ label: 'Patterns', text: String(patterns.length) });

  const command = nbt['Command'];
  if (typeof command === 'string' && command !== '') lines.push({ label: 'Command', text: command });

  const sherds = nbt['sherds'];
  if (Array.isArray(sherds)) {
    const names = sherds.filter((s): s is string => typeof s === 'string').map(itemName).filter((s) => s !== 'brick');
    if (names.length > 0) lines.push({ label: 'Sherds', text: names.join(', ') });
  }

  return lines;
}

interface Item {
  readonly id: string;
  readonly count: number;
}

function itemOf(value: NbtValue | undefined): Item | undefined {
  if (!isCompound(value)) return undefined;
  const id = value['id'];
  if (typeof id !== 'string' || id === '' || id === 'minecraft:air') return undefined;
  const count = value['count'] ?? value['Count'];
  return { id, count: typeof count === 'number' ? count : 1 };
}

function readItems(nbt: NbtCompound): Item[] | undefined {
  const list = nbt['Items'] ?? nbt['items'];
  if (!Array.isArray(list)) return undefined;
  const items: Item[] = [];
  for (const entry of list) {
    const item = itemOf(entry);
    if (item !== undefined) items.push(item);
  }
  return items;
}

function itemLines(items: readonly Item[]): SummaryLine[] {
  if (items.length === 0) return [{ label: 'Contents', text: 'empty' }];
  const total = items.reduce((n, i) => n + i.count, 0);
  const byId = new Map<string, number>();
  for (const item of items) byId.set(item.id, (byId.get(item.id) ?? 0) + item.count);
  const kinds = [...byId].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const lines: SummaryLine[] = [
    { label: 'Contents', text: `${total.toLocaleString('en')} item${total === 1 ? '' : 's'} in ${items.length} slot${items.length === 1 ? '' : 's'}` },
  ];
  for (const [id, count] of kinds.slice(0, MAX_ITEM_KINDS)) lines.push({ label: '', text: `${count.toLocaleString('en')} × ${itemName(id)}` });
  if (kinds.length > MAX_ITEM_KINDS) lines.push({ label: '', text: `${kinds.length - MAX_ITEM_KINDS} more kinds` });
  return lines;
}

function signLines(side: SignSide | undefined): string | undefined {
  if (side === undefined) return undefined;
  const lines = side.messages.map((m) => componentText(m));
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  if (lines.length === 0) return undefined;
  return lines.join('\n');
}

function headOwner(nbt: NbtCompound): string | undefined {
  const profile = nbt['profile'] ?? nbt['SkullOwner'];
  if (typeof profile === 'string') return profile || undefined;
  if (isCompound(profile)) {
    const name = profile['name'] ?? profile['Name'];
    if (typeof name === 'string' && name !== '') return name;
    return 'a custom skin';
  }
  const legacy = nbt['ExtraType'];
  return typeof legacy === 'string' && legacy !== '' ? legacy : undefined;
}

function spawnerEntity(nbt: NbtCompound): string | undefined {
  const data = nbt['SpawnData'];
  if (!isCompound(data)) return undefined;
  const entity = isCompound(data['entity']) ? data['entity'] : data;
  const id = entity['id'];
  return typeof id === 'string' && id !== '' ? id : undefined;
}

function pageText(page: NbtValue | undefined): string {
  return typeof page === 'number' ? `, page ${page + 1}` : '';
}

/** `minecraft:oak_planks` → `oak_planks`; other namespaces stay. */
export function itemName(id: string): string {
  return id.replace(/^minecraft:/, '');
}

/** Plain text of a stored text component (NBT or JSON string), formatting codes removed. */
export function componentText(value: NbtValue | undefined): string {
  if (value === undefined) return '';
  try {
    return flattenComponent(parseStoredComponent(value))
      .map((run) => run.text)
      .join('')
      .trim();
  } catch {
    return typeof value === 'string' ? value : '';
  }
}

