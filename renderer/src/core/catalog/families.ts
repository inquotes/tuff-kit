/**
 * Family lines from block names. A Family is every block of one material in every shape
 * (GLOSSARY.md); these rules find the material in a block's name. `familyOverrides.ts` fixes the
 * cases they get wrong.
 *
 * In order, for a block name (no namespace):
 *  1. An override for the name wins.
 *  2. A few rules give the Family outright:
 *     - dyed blocks are colour + material: `white_concrete_powder` → `white_concrete`, carpets and
 *       wool slabs/stairs → wool, stained glass panes → stained glass, wall banners → banner;
 *     - woods (taken from the `planks` tag): `<wood>_planks`, logs, stems, wood, hyphae, their
 *       stripped forms, and every stairs, slab, fence, gate, door, trapdoor, sign, button, pressure
 *       plate and shelf → `<wood>`. Leaves and saplings don't match and stay their own Families;
 *     - copper: one Family per oxidation stage (`copper`, `exposed_copper`, …), the waxed form joining
 *       its stage; torches, ores and raw copper are left out;
 *     - ores (`*_ore`) are each their own Family.
 *  3. Otherwise the name is reduced one step and the loop goes again from 1 with the shorter name:
 *     `potted_` and wall-mounted forms → the plain block; a shape suffix (`_stairs`, `_slab`, …) or a
 *     variant prefix (`polished_`, `cut_`, `chiseled_`, `cracked_`, `smooth_`, `mossy_`, `cobbled_`,
 *     `infested_`…) or a material suffix (`_bricks`, `_tiles`, `_pillar`) is dropped, but only when
 *     what's left names a block (directly, or with `s`, `_block` or `_planks` added).
 *     `cracked_stone_bricks` → `stone_bricks` → `stone`; `nether_bricks` stays, as `nether` isn't a block.
 *  4. When nothing more applies, the name is the Family ID, with a trailing `_block` dropped
 *     (`quartz_block` → `quartz`) and `bricks`/`tiles` made singular (`nether_bricks` → `nether_brick`).
 */

export interface NamingContext {
  /** Every block name of the Target version, without namespace. */
  readonly blocks: ReadonlySet<string>;
  /** Wood types, `oak`, `dark_oak`, `bamboo`… (from the `planks` tag). */
  readonly woods: readonly string[];
  /** Block name → Family ID; see `familyOverrides.ts`. */
  readonly overrides: Readonly<Record<string, string>>;
}

/** The 16 dye colours, longest first so `light_blue` is tried before `blue`. */
export const DYE_COLORS: readonly string[] = [
  'white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray',
  'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black',
].sort((a, b) => b.length - a.length);

/** What follows the colour in a dyed block's name → the material its Family is named after. */
const DYED: Readonly<Record<string, string>> = {
  wool: 'wool',
  carpet: 'wool',
  wool_slab: 'wool',
  wool_stairs: 'wool',
  concrete: 'concrete',
  concrete_powder: 'concrete',
  concrete_slab: 'concrete',
  concrete_stairs: 'concrete',
  terracotta: 'terracotta',
  glazed_terracotta: 'glazed_terracotta',
  stained_glass: 'stained_glass',
  stained_glass_pane: 'stained_glass',
  candle: 'candle',
  bed: 'bed',
  banner: 'banner',
  wall_banner: 'banner',
  shulker_box: 'shulker_box',
};

/** What follows `<wood>_` (or `stripped_<wood>_`) in a block of that wood's Family. */
const WOOD_PARTS: ReadonlySet<string> = new Set([
  'planks', 'log', 'wood', 'stem', 'hyphae', 'block', 'mosaic', 'mosaic_slab', 'mosaic_stairs',
  'stairs', 'slab', 'fence', 'fence_gate', 'door', 'trapdoor', 'button', 'pressure_plate', 'shelf',
  'sign', 'wall_sign', 'hanging_sign', 'wall_hanging_sign',
]);

const COPPER_STAGES = ['exposed_', 'weathered_', 'oxidized_'];

/** Longest first, so `_wall_hanging_sign` is tried before `_sign` and `_fence_gate` before `_fence`. */
export const SHAPE_SUFFIXES: readonly string[] = [
  '_wall_hanging_sign', '_hanging_sign', '_wall_sign', '_pressure_plate', '_fence_gate', '_trapdoor',
  '_stairs', '_button', '_carpet', '_fence', '_shelf', '_chain', '_sign', '_slab', '_wall', '_door',
  '_pane', '_bars', '_fan',
];

const VARIANT_PREFIXES = [
  'polished_', 'cut_', 'chiseled_', 'cracked_', 'smooth_', 'mossy_', 'cobbled_', 'infested_', 'waxed_',
  'stripped_', 'suspicious_', 'chipped_', 'damaged_', 'attached_', 'calibrated_', 'budding_', 'carved_',
];

const MATERIAL_SUFFIXES = ['_bricks', '_tiles', '_pillar'];

const WALL_MOUNTED = /(^|_)wall_(sign|hanging_sign|banner|torch|fan|head|skull)$/;

/** The Family ID of a block (`minecraft:` optional). */
export function familyOf(name: string, context: NamingContext): string {
  return familyTrace(name, context).family;
}

/**
 * The Family ID and the names the block was reduced through to get there, block first, e.g.
 * `cracked_stone_bricks` → `{ family: 'stone', steps: ['cracked_stone_bricks', 'stone_bricks', 'stone'] }`.
 */
export function familyTrace(name: string, context: NamingContext): { family: string; steps: string[] } {
  let current = name.startsWith('minecraft:') ? name.slice('minecraft:'.length) : name;
  const steps: string[] = [];
  for (;;) {
    steps.push(current);
    const override = context.overrides[current];
    if (override !== undefined) return { family: override, steps };
    const direct = directFamily(current, context);
    if (direct !== undefined) return { family: direct, steps };
    const next = reduceOnce(current, context);
    if (next === undefined || steps.includes(next) || steps.length > 16) return { family: familyId(current), steps };
    current = next;
  }
}

/** The rules that name a Family outright, or undefined. */
function directFamily(name: string, context: NamingContext): string | undefined {
  const dyed = splitDyed(name);
  if (dyed !== undefined && DYED[dyed.rest] !== undefined) return `${dyed.color}_${DYED[dyed.rest]}`;

  const wood = woodOf(name, context);
  if (wood !== undefined) return wood;

  let rest = name.startsWith('waxed_') ? name.slice('waxed_'.length) : name;
  const stage = COPPER_STAGES.find((s) => rest.startsWith(s)) ?? '';
  rest = rest.slice(stage.length);
  if (
    (/(^|_)copper(_|$)/.test(rest) || rest === 'lightning_rod') &&
    !rest.startsWith('raw_') &&
    !rest.endsWith('_ore') &&
    !rest.includes('torch')
  ) {
    return `${stage}copper`;
  }

  if (name.endsWith('_ore')) return name;
  return undefined;
}

/** `<wood>` for a block of a wood's Family, else undefined. */
export function woodOf(name: string, context: NamingContext): string | undefined {
  const plain = name.startsWith('stripped_') ? name.slice('stripped_'.length) : name;
  for (const wood of [...context.woods].sort((a, b) => b.length - a.length)) {
    if (plain.startsWith(`${wood}_`) && WOOD_PARTS.has(plain.slice(wood.length + 1))) return wood;
  }
  return undefined;
}

function splitDyed(name: string): { color: string; rest: string } | undefined {
  const color = DYE_COLORS.find((c) => name.startsWith(`${c}_`));
  return color === undefined ? undefined : { color, rest: name.slice(color.length + 1) };
}

/** One step towards the material, or undefined when no rule applies. */
function reduceOnce(name: string, context: NamingContext): string | undefined {
  const { blocks } = context;
  const dyed = splitDyed(name);
  if (dyed?.rest === 'candle_cake' && blocks.has('candle_cake')) return 'candle_cake';

  if (name.startsWith('potted_') && blocks.has(name.slice('potted_'.length))) return name.slice('potted_'.length);

  if (WALL_MOUNTED.test(name)) {
    const standing = name.replace(/(^|_)wall_/, '$1');
    if (blocks.has(standing)) return standing;
  }

  if (name.endsWith('_plant') && blocks.has(name.slice(0, -'_plant'.length))) return name.slice(0, -'_plant'.length);

  const suffix = SHAPE_SUFFIXES.find((s) => name.endsWith(s) && name.length > s.length);
  if (suffix !== undefined) {
    const base = resolveBlock(name.slice(0, -suffix.length), context);
    if (base !== undefined && base !== name) return base;
  }

  for (const prefix of VARIANT_PREFIXES) {
    if (!name.startsWith(prefix)) continue;
    const base = resolveBlock(name.slice(prefix.length), context);
    if (base !== undefined && base !== name) return base;
  }

  for (const material of MATERIAL_SUFFIXES) {
    if (!name.endsWith(material) || name.length === material.length) continue;
    const base = resolveBlock(name.slice(0, -material.length), context);
    if (base !== undefined && base !== name) return base;
  }
  return undefined;
}

/**
 * The block a shortened name stands for: itself, or with `s` (`stone_brick` → `stone_bricks`),
 * `_block` (`quartz` → `quartz_block`) or `_planks` (`spruce` → `spruce_planks`) added.
 */
export function resolveBlock(stem: string, context: NamingContext): string | undefined {
  for (const candidate of [stem, `${stem}s`, `${stem}_block`, `${stem}_planks`]) {
    if (context.blocks.has(candidate)) return candidate;
  }
  return undefined;
}

/** The Family ID for a material block's name: `quartz_block` → `quartz`, `nether_bricks` → `nether_brick`. */
export function familyId(root: string): string {
  let id = root;
  if (id.endsWith('_block') && id.length > '_block'.length) id = id.slice(0, -'_block'.length);
  if (id === 'bricks') return 'brick';
  if (id.endsWith('_bricks') || id.endsWith('_tiles')) id = id.slice(0, -1);
  return id;
}

/** `dark_oak` → `Dark Oak`. */
export function titleCase(id: string): string {
  return id
    .split('_')
    .map((word) => (word.length === 0 ? word : word[0]!.toUpperCase() + word.slice(1)))
    .join(' ');
}

/**
 * For a shaped block (`spruce_stairs`, `stone_brick_slab`, `white_carpet`), the full block it is a
 * form of, if one exists in the same Family: `spruce_planks`, `stone_bricks`, `white_wool`.
 * `familyOfName` gives the Family of another block name.
 */
export function shapedBase(
  name: string,
  context: NamingContext,
  familyOfName: (name: string) => string | undefined,
): string | undefined {
  const own = familyOfName(name);
  const suffix = SHAPE_SUFFIXES.find((s) => name.endsWith(s) && name.length > s.length);
  if (suffix === undefined) return undefined;
  const stem = name.slice(0, -suffix.length);
  const dyed = splitDyed(name);
  const candidates = [stem, `${stem}s`, `${stem}_block`, `${stem}_planks`];
  if (dyed !== undefined && (dyed.rest === 'carpet' || dyed.rest.startsWith('wool_'))) candidates.push(`${dyed.color}_wool`);
  if (dyed !== undefined && dyed.rest === 'stained_glass_pane') candidates.push(`${dyed.color}_stained_glass`);
  for (const candidate of candidates) {
    if (candidate !== name && context.blocks.has(candidate) && familyOfName(candidate) === own) return candidate;
  }
  return undefined;
}
