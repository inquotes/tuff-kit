/**
 * The item renderer: how an item stack looks in the world (item frames, shelves, campfires,
 * dropped items, display entities, armour stands), as 26.3's `ItemModelResolver` +
 * `ItemStackRenderState` draw it.
 *
 *   stack ──definition (items/<id>.json), evaluated for the stack and display context──▶ leaves
 *   leaf `model`   ──ItemModelLoader──▶ cuboids or a generated sprite ──▶ quads, tinted per index
 *   leaf `special` ──built-in geometry of the block family──▶ quads
 *   per leaf: display transform of its (base) model for the context, then the definition's
 *   `transformation`; then the caller's pose. Shade: the entity lights on the final normal.
 *
 * Results are cached per (stack appearance, display context) in item space; `bake` only moves
 * the cached quads by the caller's pose. Textures made at run time (banner and shield patterns,
 * player skins, the fallback sprite) come from `prepare`, which must run before the atlas is
 * built; everything else `bake` draws is an asset texture listed by `textures`.
 *
 * Something that can't be drawn (an Unknown item, a missing model, `end_cube`) is drawn as a
 * grey "?" sprite (`FALLBACK_TEXTURE`) and listed by `inspect`.
 */

import type { NbtCompound, NbtValue, AssetSource } from '../types.ts';
import type { CellQuad, SourceContext } from '../mesh/sources.ts';
import { entityShade, Pose, TexturePixels } from '../builtin/boxes.ts';
import type { RgbaImage } from '../atlas/png.ts';
import { readTextureMeta, crop } from '../atlas/meta.ts';
import { readColorMap } from '../tint/colormap.ts';
import { readJsonObject } from '../models/json.ts';
import { patternAssetsFrom } from '../builtin/banner.ts';
import { potPatternTextures } from '../builtin/pot.ts';
import { readHeadProfile, profileKey, type HeadProfile } from '../builtin/headProfile.ts';
import { assetSkinId, fetchedSkinId } from '../builtin/head.ts';
import { decodeSkin, delay, fallbackSkinTexture, headRegion, SKIN_WAIT_MS, skinRequest } from '../builtin/headSkin.ts';
import { defaultSkin } from '../builtin/headProfile.ts';
import { evaluateModel, type Leaf } from './definitions.ts';
import { bakeGenerated, bakeElements, type ItemQuad, type SpritePixels } from './geometry.ts';
import { ItemModelLoader, type ItemModel } from './models.ts';
import { resolveSpecial, type SpecialDeps, type SpecialDraw } from './specials.ts';
import { evaluateTint, type TintContext } from './tints.ts';
import { paletteCandidates, palettedPermutations, permute } from './paletted.ts';
import { applyItemTransform, composePose, isLeftHand } from './transform.ts';
import { component, isCompound, nbtKey, parseItemStack, type ItemStack } from './stack.ts';

export { parseItemStack, type ItemStack };
export { DEFAULTED_PROPERTIES, EVALUATED_PROPERTIES } from './definitions.ts';

/** 26.3's `ItemDisplayContext`, by serialised name. */
export type ItemDisplayContext =
  | 'none'
  | 'fixed'
  | 'ground'
  | 'head'
  | 'thirdperson_righthand'
  | 'thirdperson_lefthand'
  | 'firstperson_righthand'
  | 'firstperson_lefthand'
  | 'on_shelf'
  | 'gui';

export const ITEM_DISPLAY_CONTEXTS: readonly ItemDisplayContext[] = [
  'none', 'thirdperson_lefthand', 'thirdperson_righthand', 'firstperson_lefthand', 'firstperson_righthand',
  'head', 'gui', 'ground', 'fixed', 'on_shelf',
];

/** Textures for the atlas: every ID (asset and run-time) and the run-time images by ID. */
export interface PreparedItemTextures {
  readonly textures: ReadonlySet<string>;
  readonly images: ReadonlyMap<string, RgbaImage>;
}

export interface ItemBounds {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

export interface ItemRenderer {
  /** Every texture `bake` may use for this stack (any display context), so the atlas has them. Run-time IDs among them get their images from `prepare`. */
  textures(stack: ItemStack): readonly string[];
  /** The item's quads with its display transform for `display` applied, then `pose`; shaded and ready to emit. */
  bake(stack: ItemStack, display: ItemDisplayContext, pose: Pose): CellQuad[];
  /**
   * Before the atlas is built: looks up player-head skins (waiting at most `SKIN_WAIT_MS`), makes
   * pattern textures, and returns every texture these stacks need with the run-time images.
   */
  prepare(stacks: Iterable<ItemStack>): Promise<PreparedItemTextures>;
  /** The model's box after the display transform (`ItemStackRenderState.getModelBoundingBox`); undefined when it draws nothing. */
  bounds(stack: ItemStack, display: ItemDisplayContext): ItemBounds | undefined;
  /** What was drawn instead of the real thing, and why (empty when the item draws as in the game). */
  inspect(stack: ItemStack, display: ItemDisplayContext): { readonly quads: number; readonly fallbacks: readonly string[] };
}

/** The grey "?" sprite drawn for items that can't be drawn. */
export const FALLBACK_TEXTURE = 'tuff-kit:item/fallback';

/** A 16×16 grey tile with a white "?", one image for the program's life. */
export const FALLBACK_IMAGE: RgbaImage = (() => {
  const glyph = [
    '................',
    '.##############.',
    '#..............#',
    '#.....####.....#',
    '#....##..##....#',
    '#....##..##....#',
    '#........##....#',
    '#.......##.....#',
    '#......##......#',
    '#......##......#',
    '#..............#',
    '#......##......#',
    '#......##......#',
    '#..............#',
    '.##############.',
    '................',
  ];
  const pixels = new Uint8Array(16 * 16 * 4);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const c = glyph[y]![x]!;
      const inside = y >= 1 && y <= 14 && x >= 1 && x <= 14 && !(c === '.' && (y === 1 || y === 14) && (x === 0 || x === 15));
      const border = c === '#' && (y === 1 || y === 14 || x === 0 || x === 15);
      const i = (y * 16 + x) * 4;
      if (border) pixels.set([64, 64, 64, 255], i);
      else if (c === '#') pixels.set([240, 240, 240, 255], i);
      else if (inside) pixels.set([128, 128, 128, 255], i);
    }
  }
  return { width: 16, height: 16, pixels };
})();

/** One layer of a resolved stack, in item space. */
type Layer =
  | { readonly kind: 'quads'; readonly quads: readonly ItemQuad[]; readonly colors: readonly number[]; readonly pose: Pose }
  | { readonly kind: 'special'; readonly draw: SpecialDraw; readonly pose: Pose };

interface Look {
  readonly layers: readonly Layer[];
  readonly textures: readonly string[];
  readonly fallbacks: readonly string[];
}

interface Baked {
  /** Quads in item space (display and definition transforms applied). */
  readonly quads: readonly CellQuad[];
  readonly bounds: ItemBounds | undefined;
}

const renderers = new WeakMap<SourceContext, ItemRenderer>();

/** The item renderer for a source context (one per context, so every user shares its caches). */
export function createItemRenderer(context: SourceContext): ItemRenderer {
  let renderer = renderers.get(context);
  if (renderer === undefined) {
    renderer = new ItemRendererImpl(context);
    renderers.set(context, renderer);
  }
  return renderer;
}

function namespacedPath(id: string): [string, string] {
  const colon = id.indexOf(':');
  return colon < 0 ? ['minecraft', id] : [id.slice(0, colon), id.slice(colon + 1)];
}

class ItemRendererImpl implements ItemRenderer {
  private readonly assets: AssetSource;
  private readonly loader: ItemModelLoader;
  private readonly pixels: TexturePixels;
  private readonly frames = new Map<string, RgbaImage | undefined>();
  private readonly definitions = new Map<string, unknown>();
  private readonly runtimeImages = new Map<string, RgbaImage | undefined>();
  private readonly skins = new Map<string, string>();
  private readonly tintContext: TintContext;
  private readonly modelQuads = new Map<string, readonly ItemQuad[]>();
  private readonly looks = new Map<string, Look>();
  private readonly baked = new Map<string, Baked>();
  private readonly texturesByStack = new Map<string, readonly string[]>();
  private potPatterns: Map<string, string> | undefined;
  private permutations: ReturnType<typeof palettedPermutations> | undefined;
  private readonly deps: SpecialDeps;
  private readonly context: SourceContext;

  constructor(context: SourceContext) {
    this.context = context;
    this.assets = context.assets;
    this.loader = new ItemModelLoader(context.assets, context.resolver.models);
    this.pixels = new TexturePixels(context.assets);
    let grass: RgbaImage | undefined;
    try {
      grass = readColorMap(context.assets, 'grass');
    } catch {
      grass = undefined;
    }
    this.tintContext = { grassColorMap: grass };
    this.runtimeImages.set(FALLBACK_TEXTURE, FALLBACK_IMAGE);
    this.frames.set(FALLBACK_TEXTURE, FALLBACK_IMAGE);
    const patternAsset = patternAssetsFrom(context.assets);
    this.deps = {
      assets: context.assets,
      pixels: this.pixels,
      patternAsset,
      potPatterns: () => (this.potPatterns ??= potPatternTextures(context)),
      runtime: (id, make) => this.runtime(id, make),
      skinFor: (profile) => this.skinFor(profile),
    };
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  textures(stack: ItemStack): readonly string[] {
    const key = stackKey(stack);
    let textures = this.texturesByStack.get(key);
    if (textures === undefined) {
      const all = new Set<string>();
      for (const display of ITEM_DISPLAY_CONTEXTS) for (const t of this.look(stack, display).textures) all.add(t);
      textures = [...all];
      this.texturesByStack.set(key, textures);
    }
    return textures;
  }

  bake(stack: ItemStack, display: ItemDisplayContext, pose: Pose): CellQuad[] {
    const baked = this.bakeItemSpace(stack, display);
    const out: CellQuad[] = new Array(baked.quads.length);
    const m = pose.m;
    for (let q = 0; q < baked.quads.length; q++) {
      const quad = baked.quads[q]!;
      const src = quad.positions;
      const positions = new Float32Array(12);
      for (let v = 0; v < 4; v++) {
        const x = src[v * 3]!;
        const y = src[v * 3 + 1]!;
        const z = src[v * 3 + 2]!;
        positions[v * 3] = m[0]! * x + m[1]! * y + m[2]! * z + m[3]!;
        positions[v * 3 + 1] = m[4]! * x + m[5]! * y + m[6]! * z + m[7]!;
        positions[v * 3 + 2] = m[8]! * x + m[9]! * y + m[10]! * z + m[11]!;
      }
      out[q] = { ...quad, positions, shade: shadeOf(positions) };
    }
    return out;
  }

  async prepare(stacks: Iterable<ItemStack>): Promise<PreparedItemTextures> {
    const list = [...stacks];
    await this.fetchSkins(list);
    const textures = new Set<string>();
    for (const stack of list) for (const t of this.textures(stack)) textures.add(t);
    const images = new Map<string, RgbaImage>();
    for (const id of textures) {
      const image = this.runtimeImages.get(id);
      if (image !== undefined) images.set(id, image);
    }
    return { textures, images };
  }

  bounds(stack: ItemStack, display: ItemDisplayContext): ItemBounds | undefined {
    return this.bakeItemSpace(stack, display).bounds;
  }

  inspect(stack: ItemStack, display: ItemDisplayContext): { readonly quads: number; readonly fallbacks: readonly string[] } {
    return { quads: this.bakeItemSpace(stack, display).quads.length, fallbacks: this.look(stack, display).fallbacks };
  }

  // -------------------------------------------------------------------------
  // Resolution
  // -------------------------------------------------------------------------

  private definition(id: string): unknown {
    if (!this.definitions.has(id)) {
      const [ns, path] = namespacedPath(id);
      const read = readJsonObject(this.assets, `assets/${ns}/items/${path}.json`);
      this.definitions.set(id, read.ok ? read.value['model'] : undefined);
    }
    return this.definitions.get(id);
  }

  private look(stack: ItemStack, display: ItemDisplayContext): Look {
    const key = `${display}|${stackKey(stack)}`;
    let look = this.looks.get(key);
    if (look === undefined) {
      look = this.resolve(stack, display);
      this.looks.set(key, look);
    }
    return look;
  }

  private resolve(stack: ItemStack, display: ItemDisplayContext): Look {
    const definition = this.definition(stack.id);
    const fallbacks: string[] = [];
    const layers: Layer[] = [];
    const textures = new Set<string>();
    const leftHand = isLeftHand(display);
    const leaves: Leaf[] = definition === undefined ? [{ kind: 'missing', why: `no item definition for ${stack.id}` }] : evaluateModel(definition, stack, display);

    const placeholder = (why: string) => {
      fallbacks.push(why);
      const model = this.loader.load('minecraft:item/generated');
      layers.push({
        kind: 'quads',
        quads: this.generatedQuads([FALLBACK_TEXTURE]),
        colors: [],
        pose: applyItemTransform(Pose.IDENTITY, model.display.get(display), leftHand),
      });
      textures.add(FALLBACK_TEXTURE);
    };

    for (const leaf of leaves) {
      if (leaf.kind === 'missing') {
        placeholder(leaf.why);
        continue;
      }
      if (leaf.kind === 'model') {
        const model = this.loader.load(leaf.model);
        if (model.missing) {
          placeholder(`model ${leaf.model} does not exist`);
          continue;
        }
        const quads = this.quadsOf(model);
        const pose = withLocal(applyItemTransform(Pose.IDENTITY, model.display.get(display), leftHand), leaf.transform);
        const colors = leaf.tints.map((tint) => evaluateTint(tint, stack, this.tintContext));
        for (const q of quads) textures.add(q.texture);
        layers.push({ kind: 'quads', quads, colors, pose });
        continue;
      }
      const draw = resolveSpecial(leaf.special, stack, this.deps);
      if (draw === undefined) {
        placeholder(`special model ${String(leaf.special['type'])} is not drawn`);
        continue;
      }
      const base = this.loader.load(leaf.base);
      const pose = withLocal(applyItemTransform(Pose.IDENTITY, base.display.get(display), leftHand), leaf.transform);
      for (const t of draw.textures) textures.add(t);
      for (const t of draw.runtimeTextures) textures.add(t);
      layers.push({ kind: 'special', draw, pose });
    }
    return { layers, textures: [...textures], fallbacks };
  }

  private quadsOf(model: ItemModel): readonly ItemQuad[] {
    let quads = this.modelQuads.get(model.id);
    if (quads === undefined) {
      const geometry = model.geometry;
      quads =
        geometry.kind === 'elements'
          ? bakeElements(geometry.model, this.spritePixels)
          : geometry.kind === 'generated'
            ? this.generatedQuads(geometry.layers)
            : [];
      this.modelQuads.set(model.id, quads);
    }
    return quads;
  }

  private generatedQuads(layers: readonly string[]): readonly ItemQuad[] {
    const key = `generated|${layers.join('|')}`;
    let quads = this.modelQuads.get(key);
    if (quads === undefined) {
      quads = bakeGenerated(layers, this.spritePixels);
      this.modelQuads.set(key, quads);
    }
    return quads;
  }

  /** A sprite's first animation frame. */
  private readonly spritePixels: SpritePixels = (texture) => {
    if (this.frames.has(texture)) return this.frames.get(texture);
    let image = this.pixels.get(texture) ?? this.permuted(texture);
    if (image !== undefined) {
      try {
        const frame = readTextureMeta(this.assets, texture, image.width, image.height).frame;
        if (frame !== undefined) image = crop(image, frame.x, frame.y, frame.width, frame.height);
      } catch {
        // unreadable meta: the whole image
      }
    }
    this.frames.set(texture, image);
    return image;
  };

  /** A sprite an atlas makes from a palette permutation (armour trims), as a run-time image under its own ID. */
  private permuted(texture: string): RgbaImage | undefined {
    const permutation = (this.permutations ??= palettedPermutations(this.assets)).get(texture);
    if (permutation === undefined) return undefined;
    return this.runtime(texture, () => {
      const base = this.pixels.get(permutation.base);
      const key = paletteCandidates(permutation.key).map((id) => this.pixels.get(id)).find((i) => i !== undefined);
      const palette = paletteCandidates(permutation.palette).map((id) => this.pixels.get(id)).find((i) => i !== undefined);
      return base === undefined || key === undefined || palette === undefined ? undefined : permute(base, key, palette);
    });
  }

  private bakeItemSpace(stack: ItemStack, display: ItemDisplayContext): Baked {
    const key = `${display}|${stackKey(stack)}`;
    let baked = this.baked.get(key);
    if (baked !== undefined) return baked;
    const look = this.look(stack, display);
    const quads: CellQuad[] = [];
    for (const layer of look.layers) {
      if (layer.kind === 'special') {
        quads.push(...layer.draw.bake(layer.pose));
        continue;
      }
      const m = layer.pose.m;
      for (const q of layer.quads) {
        const positions = new Float32Array(12);
        for (let v = 0; v < 4; v++) {
          const x = q.positions[v * 3]!;
          const y = q.positions[v * 3 + 1]!;
          const z = q.positions[v * 3 + 2]!;
          positions[v * 3] = m[0]! * x + m[1]! * y + m[2]! * z + m[3]!;
          positions[v * 3 + 1] = m[4]! * x + m[5]! * y + m[6]! * z + m[7]!;
          positions[v * 3 + 2] = m[8]! * x + m[9]! * y + m[10]! * z + m[11]!;
        }
        const color = q.tintIndex >= 0 && q.tintIndex < layer.colors.length ? layer.colors[q.tintIndex]! : -1;
        quads.push({
          positions,
          uvs: q.uvs,
          texture: q.texture,
          layer: q.layer,
          shade: shadeOf(positions),
          color: color === 0xffffff ? -1 : color,
          emission: q.emission,
        });
      }
    }
    baked = { quads, bounds: boundsOf(quads) };
    this.baked.set(key, baked);
    return baked;
  }

  // -------------------------------------------------------------------------
  // Run-time textures
  // -------------------------------------------------------------------------

  private runtime(id: string, make: () => RgbaImage | undefined): RgbaImage | undefined {
    if (!this.runtimeImages.has(id)) this.runtimeImages.set(id, make());
    return this.runtimeImages.get(id);
  }

  /** The texture a profile's head shows: a fetched skin when `prepare` got one, else the asset-stack fallback. */
  private skinFor(raw: NbtCompound | string | undefined): string | undefined {
    const profile = raw === undefined ? undefined : readHeadProfile({ profile: raw });
    const known = this.skins.get(profileKey(profile));
    if (known !== undefined) return known;
    return this.assetSkin(fallbackSkinTexture(profile)) ?? this.assetSkin(defaultSkin(profile));
  }

  private assetSkin(textureId: string): string | undefined {
    const id = assetSkinId(textureId);
    return this.runtime(id, () => headRegion(this.assets, textureId)) === undefined ? undefined : id;
  }

  private async fetchSkins(stacks: readonly ItemStack[]): Promise<void> {
    const fetcher = this.context.skins;
    const wanted = new Map<string, HeadProfile>();
    for (const stack of stacks) {
      if (stack.id !== 'minecraft:player_head') continue;
      const raw = component(stack, 'profile');
      if (raw === undefined || !(typeof raw === 'string' || isCompound(raw))) continue;
      const profile = readHeadProfile({ profile: raw });
      const key = profileKey(profile);
      if (profile !== undefined && !this.skins.has(key)) wanted.set(key, profile);
    }
    if (fetcher === undefined || wanted.size === 0) return;
    const deadline = delay(SKIN_WAIT_MS);
    await Promise.all(
      [...wanted].map(async ([key, profile]) => {
        const request = skinRequest(profile);
        if (request === undefined) return;
        const response = await Promise.race([fetcher(request).catch(() => undefined), deadline]);
        if (response === undefined) return;
        const id = fetchedSkinId(response.hash);
        if (this.runtime(id, () => decodeSkin(response.png)) === undefined) return;
        this.skins.set(key, id);
        // Looks resolved before the skin arrived are stale.
        this.looks.clear();
        this.baked.clear();
        this.texturesByStack.clear();
      }),
    );
  }
}

/** Display transform, then the definition's transformation. */
function withLocal(display: Pose, local: Pose | undefined): Pose {
  return local === undefined ? display : composePose(display, local);
}

/** Shade from the quad's final facing (Newell normal), as the entity lights give it. */
function shadeOf(p: Float32Array): number {
  let x = 0;
  let y = 0;
  let z = 0;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    x += (p[i * 3 + 1]! - p[j * 3 + 1]!) * (p[i * 3 + 2]! + p[j * 3 + 2]!);
    y += (p[i * 3 + 2]! - p[j * 3 + 2]!) * (p[i * 3]! + p[j * 3]!);
    z += (p[i * 3]! - p[j * 3]!) * (p[i * 3 + 1]! + p[j * 3 + 1]!);
  }
  const l = Math.hypot(x, y, z);
  return l === 0 ? entityShade(0, 1, 0) : entityShade(x / l, y / l, z / l);
}

function boundsOf(quads: readonly CellQuad[]): ItemBounds | undefined {
  if (quads.length === 0) return undefined;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const q of quads) {
    for (let v = 0; v < 4; v++) {
      for (let a = 0; a < 3; a++) {
        const c = q.positions[v * 3 + a]!;
        if (c < min[a]!) min[a] = c;
        if (c > max[a]!) max[a] = c;
      }
    }
  }
  return { min, max };
}

/** What makes two stacks look alike: the ID and every component (count doesn't change one item's look). */
function stackKey(stack: ItemStack): string {
  return `${stack.id}|${nbtKey(stack.components)}`;
}

/** Re-exported for block sources: reads an item list (`Items: [{Slot, …}]`) into stacks by slot. */
export function readItemsBySlot(list: NbtValue | undefined, size: number): (ItemStack | undefined)[] {
  const out: (ItemStack | undefined)[] = new Array(size).fill(undefined);
  if (!Array.isArray(list)) return out;
  list.forEach((entry, index) => {
    if (!isCompound(entry)) return;
    const slotRaw = entry['Slot'] ?? entry['slot'];
    const slot = typeof slotRaw === 'number' ? slotRaw : index;
    if (slot < 0 || slot >= size) return;
    out[slot] = parseItemStack(entry);
  });
  return out;
}
