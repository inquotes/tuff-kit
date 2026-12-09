/**
 * The block catalog: every block of a Target version with its Family, shape, block-state
 * properties and how it looks (colour, value, busyness), computed from the client jar alone.
 * Terms follow /GLOSSARY.md. The in-memory form is plain JSON data, the same as `blocks.json`.
 */

/**
 * Bump when the shape of `Catalog` or the meaning of a field changes, so cached `blocks.json`
 * files are rebuilt. (Rule changes are caught separately by the Node loader, which hashes the
 * catalog's source files.)
 */
export const CATALOG_FORMAT = 1;

/**
 * What a block is, as far as building goes. Taken from block tags where a tag exists
 * (`stairs`, `slabs`, `walls`, `fences`, `fence_gates`, `doors`, `trapdoors`, `buttons`,
 * `pressure_plates`, the sign tags, `wool_carpets`, `bars`, `chains`, `wooden_shelves`, `leaves`),
 * else from the name (`_pane`, `_carpet`), else from the model: `full` when the default state's
 * model covers all six sides of the cube, `pillar` when it does and the block has an `axis`
 * property (logs, wood, stems, basalt, quartz and purpur pillars, hay), `other` for the rest.
 */
export type Shape =
  | 'full'
  | 'pillar'
  | 'stairs'
  | 'slab'
  | 'wall'
  | 'fence'
  | 'fence_gate'
  | 'door'
  | 'trapdoor'
  | 'pane'
  | 'bars'
  | 'chain'
  | 'button'
  | 'pressure_plate'
  | 'sign'
  | 'wall_sign'
  | 'hanging_sign'
  | 'wall_hanging_sign'
  | 'carpet'
  | 'shelf'
  | 'leaves'
  | 'other';

/** Every `Shape`, in the order families list them. */
export const SHAPES: readonly Shape[] = [
  'full',
  'pillar',
  'stairs',
  'slab',
  'wall',
  'fence',
  'fence_gate',
  'door',
  'trapdoor',
  'pane',
  'bars',
  'chain',
  'button',
  'pressure_plate',
  'sign',
  'wall_sign',
  'hanging_sign',
  'wall_hanging_sign',
  'carpet',
  'shelf',
  'leaves',
  'other',
];

/** Shapes that are a cut-down form of some full block (`spruce_stairs` of `spruce_planks`). */
export const SHAPED: ReadonlySet<Shape> = new Set<Shape>([
  'stairs',
  'slab',
  'wall',
  'fence',
  'fence_gate',
  'door',
  'trapdoor',
  'pane',
  'bars',
  'chain',
  'button',
  'pressure_plate',
  'sign',
  'wall_sign',
  'hanging_sign',
  'wall_hanging_sign',
  'carpet',
  'shelf',
]);

/** How a block looks when drawn, reduced to a few numbers. See `appearance.ts` for the method. */
export interface Look {
  /** Average colour, sRGB `#rrggbb`. */
  readonly color: string;
  /** CIELAB L* of `color`, 0 (black) to 100 (white), one decimal. */
  readonly value: number;
  /** CIELAB hue angle h(ab) of `color` in degrees, 0–360. Meaningless when `chroma` is small (greys). */
  readonly hue: number;
  /** CIELAB chroma C*(ab) of `color`: 0 for greys, ~30 for clearly coloured blocks, up to ~100. */
  readonly chroma: number;
}

export interface CatalogBlock extends Look {
  /** Namespaced ID, `minecraft:spruce_stairs`. */
  readonly id: string;
  /** The game's English name, `Spruce Stairs`. */
  readonly name: string;
  /** Family ID, `spruce`. */
  readonly family: string;
  readonly shape: Shape;
  /**
   * Block-state properties and their values as the blockstate file mentions them (numbers sorted).
   * Properties no model depends on (`waterlogged`, a leaf's `distance`) don't appear in the file
   * and so aren't listed. Empty when the file has a single `""` variant.
   */
  readonly properties: Readonly<Record<string, readonly string[]>>;
  /**
   * How busy the drawn texture is, 0 (flat colour, concrete) to 1 (very noisy). Mean CIE76 ΔE between
   * neighbouring texels of the drawn views, divided by `BUSY_SCALE` and capped at 1.
   */
  readonly busy: number;
  /** Share of the drawn views the block covers, alpha-weighted: 1 for an opaque cube, ~0.3 for glass, small for a torch. */
  readonly coverage: number;
  /** The texture that contributes most to `color` (`minecraft:block/spruce_planks`), or null for invisible blocks. */
  readonly texture: string | null;
  /**
   * Where the colour came from: `model` (the drawn views of the block's model), `texture` (a whole
   * texture: block entities and fluids, which have no model geometry), or `none` (invisible: air, light).
   */
  readonly sampled: 'model' | 'texture' | 'none';
  /** For a shaped block: the full block it is cut from (`minecraft:spruce_planks` for `spruce_stairs`). */
  readonly base?: string;
  /** For a full block: its shaped variants by shape (`{stairs: 'minecraft:spruce_stairs', slab: …}`). */
  readonly variants?: Readonly<Partial<Record<Shape, string>>>;
}

export interface CatalogFamily extends Look {
  /** The snake_case slug written in Palette files: `spruce`, `dark_oak`, `white_concrete`. */
  readonly id: string;
  /** Shown in the picker: `Dark Oak`. */
  readonly name: string;
  /** The block whose look stands for the Family (planks for a wood, the plain block for a stone). */
  readonly representative: string;
  /** Lowest and highest `value` among the Family's full and pillar blocks (all members when it has none). */
  readonly valueRange: readonly [number, number];
  /** Member block IDs by shape; only shapes the Family has. */
  readonly shapes: Readonly<Partial<Record<Shape, readonly string[]>>>;
  /** Every member block ID, sorted. */
  readonly members: readonly string[];
}

export interface Catalog {
  readonly format: number;
  /** Target version, `26.3`. */
  readonly version: string;
  /** By Family ID, sorted by ID. */
  readonly families: Readonly<Record<string, CatalogFamily>>;
  /** By namespaced block ID, sorted by ID. */
  readonly blocks: Readonly<Record<string, CatalogBlock>>;
}
