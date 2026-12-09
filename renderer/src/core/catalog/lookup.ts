import { namespaced } from '../assets/files.ts';
import { FAMILY_OVERRIDES } from './familyOverrides.ts';
import { familyTrace, type NamingContext } from './families.ts';
import type { Catalog, CatalogFamily, Shape } from './types.ts';

/** The Family a block belongs to (`minecraft:` optional), or undefined for an Unknown block. */
export function familyOfBlock(catalog: Catalog, blockId: string): CatalogFamily | undefined {
  const block = catalog.blocks[namespaced(blockId)];
  return block === undefined ? undefined : catalog.families[block.family];
}

/**
 * A full block's variant of the given shape: (`spruce_planks`, `stairs`) → `minecraft:spruce_stairs`.
 * Also works from any shaped sibling: (`spruce_slab`, `stairs`) → `minecraft:spruce_stairs`.
 */
export function shapedVariant(catalog: Catalog, blockId: string, shape: Shape): string | undefined {
  const block = catalog.blocks[namespaced(blockId)];
  if (block === undefined) return undefined;
  if (block.shape === shape) return block.id;
  const base = block.base === undefined ? block : catalog.blocks[block.base];
  return base?.variants?.[shape];
}

/** Families sorted for the picker by hue; greys (chroma below `greyChroma`) last, dark to light. */
export function familiesByHue(catalog: Catalog, greyChroma = 8): CatalogFamily[] {
  const all = Object.values(catalog.families);
  const coloured = all.filter((f) => f.chroma >= greyChroma).sort((a, b) => a.hue - b.hue || a.value - b.value);
  const greys = all.filter((f) => f.chroma < greyChroma).sort((a, b) => a.value - b.value);
  return [...coloured, ...greys];
}

/** Families sorted dark to light. */
export function familiesByValue(catalog: Catalog): CatalogFamily[] {
  return Object.values(catalog.families).sort((a, b) => a.value - b.value || a.id.localeCompare(b.id));
}

/**
 * Why a block is in its Family under the current rules: the names it reduces through, block first.
 * Uses the catalog's block list, and its wood Families (those with `<id>_planks`) as the woods.
 */
export function explainFamily(
  catalog: Catalog,
  blockId: string,
  overrides: Readonly<Record<string, string>> = FAMILY_OVERRIDES,
): { family: string; steps: string[]; override: boolean } {
  const blocks = new Set(Object.keys(catalog.blocks).map((id) => id.slice(id.indexOf(':') + 1)));
  const woods = Object.keys(catalog.families).filter((id) => blocks.has(`${id}_planks`));
  const context: NamingContext = { blocks, woods, overrides };
  const trace = familyTrace(namespaced(blockId), context);
  const last = trace.steps[trace.steps.length - 1]!;
  return { ...trace, override: overrides[last] !== undefined };
}
