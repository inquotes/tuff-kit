import { namespaced } from './ids.ts';
import { isObject } from './json.ts';

/** One entry of a model's `textures`: a `#reference` to another variable, or a sprite. */
export type TextureSlot =
  | { readonly kind: 'ref'; readonly target: string }
  | { readonly kind: 'sprite'; readonly id: string; readonly forceTranslucent: boolean };

export interface ResolvedTexture {
  readonly id: string;
  readonly forceTranslucent: boolean;
}

export interface TextureResolution {
  readonly resolved: ReadonlyMap<string, ResolvedTexture>;
  /** Variable name → why it didn't resolve. */
  readonly unresolved: ReadonlyMap<string, string>;
}

/**
 * Parses a model's `textures` object. A value is `"#other"`, a sprite ID, or (26.x)
 * `{ "sprite": id, "force_translucent": bool }`.
 */
export function parseTextureSlots(raw: unknown, problems: string[]): Map<string, TextureSlot> {
  const slots = new Map<string, TextureSlot>();
  if (raw === undefined) return slots;
  if (!isObject(raw)) {
    problems.push('"textures" is not an object');
    return slots;
  }
  for (const [name, value] of Object.entries(raw)) {
    if (typeof value === 'string') {
      slots.set(
        name,
        value.startsWith('#')
          ? { kind: 'ref', target: value.slice(1) }
          : { kind: 'sprite', id: namespaced(value), forceTranslucent: false },
      );
    } else if (isObject(value) && typeof value['sprite'] === 'string') {
      slots.set(name, {
        kind: 'sprite',
        id: namespaced(value['sprite']),
        forceTranslucent: value['force_translucent'] === true,
      });
    } else {
      problems.push(`texture variable "${name}" has an unreadable value`);
    }
  }
  return slots;
}

/**
 * Merges the slots of a parent chain (root first, so children override parents) and follows
 * `#references`, which are looked up in the merged map: a parent's `#side` means the child's `side`.
 */
export function resolveTextureSlots(chainRootFirst: readonly ReadonlyMap<string, TextureSlot>[]): TextureResolution {
  const merged = new Map<string, TextureSlot>();
  for (const slots of chainRootFirst) for (const [name, slot] of slots) merged.set(name, slot);

  const resolved = new Map<string, ResolvedTexture>();
  const unresolved = new Map<string, string>();
  for (const name of merged.keys()) {
    const seen: string[] = [];
    let current = name;
    for (;;) {
      const slot = merged.get(current);
      if (slot === undefined) {
        unresolved.set(name, `#${seen.join(' → #')} → #${current}, which is not defined`);
        break;
      }
      if (slot.kind === 'sprite') {
        resolved.set(name, { id: slot.id, forceTranslucent: slot.forceTranslucent });
        break;
      }
      seen.push(current);
      if (seen.includes(slot.target)) {
        unresolved.set(name, `#${[...seen, slot.target].join(' → #')} is a reference cycle`);
        break;
      }
      current = slot.target;
    }
  }
  return { resolved, unresolved };
}
