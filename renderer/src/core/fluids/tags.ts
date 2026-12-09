/**
 * Block tags read from the game's data files (`data/<namespace>/tags/block/<path>.json`), with
 * nested `#tag` references expanded. The fluid renderer consults one (`blocks_fluid_flow`).
 */

import type { AssetSource } from '../types.ts';

type TagEntry = string | { readonly id?: unknown };

/** Every block name (namespaced) in the tag; empty when the tag file is missing or unreadable. */
export function readBlockTag(assets: AssetSource, tag: string, seen: Set<string> = new Set()): Set<string> {
  const out = new Set<string>();
  const id = tag.includes(':') ? tag : `minecraft:${tag}`;
  if (seen.has(id)) return out;
  seen.add(id);
  const [namespace, path] = id.split(':') as [string, string];
  const bytes = assets.read(`data/${namespace}/tags/block/${path}.json`);
  if (bytes === undefined) return out;
  let values: unknown;
  try {
    values = (JSON.parse(new TextDecoder().decode(bytes)) as { values?: unknown }).values;
  } catch {
    return out;
  }
  if (!Array.isArray(values)) return out;
  for (const entry of values as TagEntry[]) {
    const value = typeof entry === 'string' ? entry : typeof entry?.id === 'string' ? entry.id : undefined;
    if (value === undefined) continue;
    if (value.startsWith('#')) for (const name of readBlockTag(assets, value.slice(1), seen)) out.add(name);
    else out.add(value.includes(':') ? value : `minecraft:${value}`);
  }
  return out;
}
