/**
 * Heads and skulls (skeleton, wither skeleton, zombie, creeper, piglin, dragon, player; ground and
 * wall): the game's `SkullBlockRenderer` with `SkullModel` (mob and humanoid head layers),
 * `PiglinHeadModel` and `DragonHeadModel`, 26.3, written from their numbers and checked against
 * the jar. Drawn at rest: the dragon's jaw at xRot 0.2, the piglin's ears at zRot ∓0.7 (their
 * `animationPos` is 0 unless powered).
 *
 * Placement (`createGroundTransformation`/`createWallTransformation`): on the ground
 * translate(½, 0, ½) · rotateY(−rotation × 22.5°) · scale(−1, −1, 1); on a wall
 * translate(½ − step.x/4, ¼, ½ − step.z/4) · rotateY(−opposite(facing).toYRot()) · scale(−1, −1, 1).
 *
 * Player heads show the profile's skin: fetched through `SourceContext.skins` during `prepare`
 * (waiting at most `SKIN_WAIT_MS`), else the profile's resource-pack texture, else the default
 * skin its UUID picks. Each is drawn from its head region (the top 64×16 texels) as a runtime
 * texture. The game draws skins `entityTranslucent`; they are alpha-tested here.
 */

import type { BlockEntity, BlockState, BlockVolume } from '../types.ts';
import type { RgbaImage } from '../atlas/png.ts';
import type { CellContext, CellQuad, GeometrySource, QuadSink, SourceContext } from '../mesh/sources.ts';
import { bakeEntityModel, DEGREES, horizontalYRot, Pose, TexturePixels, type EntityModel, type EntityPart } from './boxes.ts';
import { defaultSkin, readHeadProfile, type HeadProfile } from './headProfile.ts';
import { decodeSkin, delay, fallbackSkinTexture, HEAD_SHEET, headRegion, SKIN_WAIT_MS, skinRequest, type SkinRequest } from './headSkin.ts';

export type SkullType = 'skeleton' | 'wither_skeleton' | 'zombie' | 'player' | 'creeper' | 'dragon' | 'piglin';

/** `SkullBlockRenderer.SKIN_BY_TYPE` (the player's is per head). */
export const SKULL_TEXTURES: Readonly<Record<Exclude<SkullType, 'player'>, string>> = {
  skeleton: 'minecraft:entity/skeleton/skeleton',
  wither_skeleton: 'minecraft:entity/skeleton/wither_skeleton',
  zombie: 'minecraft:entity/zombie/zombie',
  creeper: 'minecraft:entity/creeper/creeper',
  dragon: 'minecraft:entity/enderdragon/dragon',
  piglin: 'minecraft:entity/piglin/piglin',
};

const HEAD_BOX = { uv: [0, 0], from: [-4, -8, -4], size: [8, 8, 8] } as const;

/** `SkullModel.createMobHeadLayer`: skeleton, wither skeleton, creeper. */
export const MOB_HEAD_MODEL: EntityModel = { sheet: [64, 32], parts: [{ boxes: [HEAD_BOX] }] };

const HUMANOID_HEAD: EntityPart = {
  boxes: [HEAD_BOX],
  children: [{ boxes: [{ uv: [32, 0], from: [-4, -8, -4], size: [8, 8, 8], inflate: 0.25 }] }], // hat
};

/** `SkullModel.createHumanoidHeadLayer` (zombie; player heads use it on the skin's 64×16 head region). */
export function humanoidHeadModel(sheet: readonly [number, number]): EntityModel {
  return { sheet, parts: [HUMANOID_HEAD] };
}

/** `PiglinHeadModel` at rest. */
export const PIGLIN_HEAD_MODEL: EntityModel = {
  sheet: [64, 64],
  parts: [
    {
      boxes: [
        { uv: [0, 0], from: [-5, -8, -4], size: [10, 8, 8] },
        { uv: [31, 1], from: [-2, -4, -5], size: [4, 4, 1] },
        { uv: [2, 4], from: [2, -2, -5], size: [1, 2, 1] },
        { uv: [2, 0], from: [-3, -2, -5], size: [1, 2, 1] },
      ],
      children: [
        { offset: [4.5, -6, 0], rotation: [0, 0, -0.7], boxes: [{ uv: [51, 6], from: [0, 0, -2], size: [1, 5, 4] }] }, // left ear
        { offset: [-4.5, -6, 0], rotation: [0, 0, 0.7], boxes: [{ uv: [39, 6], from: [-1, 0, -2], size: [1, 5, 4] }] }, // right ear
      ],
    },
  ],
};

/** `DragonHeadModel` at rest. `PartPose.scaled(0.75)` scales the head's offset as well. */
export const DRAGON_HEAD_MODEL: EntityModel = {
  sheet: [256, 256],
  parts: [
    {
      offset: [0, -7.986666202545166 * 0.75, 0],
      scale: [0.75, 0.75, 0.75],
      boxes: [
        { uv: [176, 44], from: [-6, -1, -24], size: [12, 5, 16] }, // upper lip
        { uv: [112, 30], from: [-8, -8, -10], size: [16, 16, 16] }, // upper head
        { uv: [0, 0], from: [-5, -12, -4], size: [2, 4, 6], mirror: true }, // scale
        { uv: [112, 0], from: [-5, -3, -22], size: [2, 2, 4], mirror: true }, // nostril
        { uv: [0, 0], from: [3, -12, -4], size: [2, 4, 6] }, // scale
        { uv: [112, 0], from: [3, -3, -22], size: [2, 2, 4] }, // nostril
      ],
      children: [{ offset: [0, 4, -8], rotation: [0.2, 0, 0], boxes: [{ uv: [176, 65], from: [-6, 0, -16], size: [12, 4, 16] }] }], // jaw
    },
  ],
};

/** The head's type and whether it hangs on a wall; undefined for other blocks. */
export function skullKind(name: string): { type: SkullType; wall: boolean } | undefined {
  const match = /^minecraft:(skeleton|wither_skeleton|zombie|player|creeper|dragon|piglin)_(wall_)?(skull|head)$/.exec(name);
  if (match === null) return undefined;
  const type = match[1] as SkullType;
  // Skeletons are skulls, the rest heads.
  if ((match[3] === 'skull') !== (type === 'skeleton' || type === 'wither_skeleton')) return undefined;
  return { type, wall: match[2] !== undefined };
}

const STEPS: Readonly<Record<string, readonly [number, number]>> = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] };

/** The skull's transform; undefined for a state it can't place. */
export function skullPose(state: BlockState): Pose | undefined {
  const kind = skullKind(state.name);
  if (kind === undefined) return undefined;
  if (!kind.wall) {
    const rotation = Number(state.properties['rotation'] ?? '0');
    if (!Number.isFinite(rotation)) return undefined;
    return Pose.IDENTITY.translate(0.5, 0, 0.5).rotateY(-rotation * 22.5 * DEGREES).scale(-1, -1, 1);
  }
  const facing = state.properties['facing'];
  const yRot = horizontalYRot(facing);
  const step = facing === undefined ? undefined : STEPS[facing];
  if (yRot === undefined || step === undefined) return undefined;
  const opposite = (yRot + 180) % 360;
  return Pose.IDENTITY.translate(0.5 - step[0] * 0.25, 0.25, 0.5 - step[1] * 0.25)
    .rotateY(-opposite * DEGREES)
    .scale(-1, -1, 1);
}

function mobModel(type: Exclude<SkullType, 'player'>): EntityModel {
  switch (type) {
    case 'zombie':
      return humanoidHeadModel([64, 64]);
    case 'piglin':
      return PIGLIN_HEAD_MODEL;
    case 'dragon':
      return DRAGON_HEAD_MODEL;
    default:
      return MOB_HEAD_MODEL;
  }
}

const PLAYER_HEAD_MODEL = humanoidHeadModel(HEAD_SHEET);
const RUNTIME_PREFIX = 'tuff-kit:skin/';

/** The runtime texture for a fetched skin, by its texture hash. */
export function fetchedSkinId(hash: string): string {
  return `${RUNTIME_PREFIX}${hash}`;
}

/** The runtime texture for a skin from the asset stack (default skins, profile `texture`). */
export function assetSkinId(textureId: string): string {
  return `${RUNTIME_PREFIX}asset/${textureId.replace(':', '/')}`;
}

function requestKey(request: SkinRequest): string {
  return request.hash !== undefined ? `h:${request.hash}` : request.id !== undefined ? `i:${request.id}` : `n:${(request.name ?? '').toLowerCase()}`;
}

export function headSource(context: Pick<SourceContext, 'assets' | 'skins'>): GeometrySource {
  const pixels = new TexturePixels(context.assets);
  /** Runtime skin images, one per ID for the source's life (atlases are reused by image identity). */
  const images = new Map<string, RgbaImage | undefined>();
  /** Lookups answered so far, by request: the texture hash, or undefined for none. */
  const answered = new Map<string, string | undefined>();
  /** The skin texture each player head was given by the last `prepare`. */
  const skinOf = new WeakMap<BlockEntity, string>();

  const assetSkin = (textureId: string): string | undefined => {
    const id = assetSkinId(textureId);
    if (!images.has(id)) images.set(id, headRegion(context.assets, textureId));
    return images.get(id) === undefined ? undefined : id;
  };

  /** The asset-stack skin for a profile: its `texture`, else the default skin by UUID. */
  const fallback = (profile: HeadProfile | undefined): string | undefined => assetSkin(fallbackSkinTexture(profile)) ?? assetSkin(defaultSkin(profile));

  const fetchAll = async (requests: ReadonlyMap<string, SkinRequest>): Promise<void> => {
    const skins = context.skins;
    if (skins === undefined || requests.size === 0) return;
    const deadline = delay(SKIN_WAIT_MS);
    await Promise.all(
      [...requests].map(async ([key, request]) => {
        const response = await Promise.race([skins(request).catch(() => undefined), deadline]);
        if (response === undefined) return; // failed or late: the default skin this time, asked again next load
        const id = fetchedSkinId(response.hash);
        if (!images.has(id)) images.set(id, decodeSkin(response.png));
        answered.set(key, images.get(id) === undefined ? undefined : response.hash);
      }),
    );
  };

  return {
    name: 'head',
    resolve(state) {
      const kind = skullKind(state.name);
      const pose = skullPose(state);
      if (kind === undefined || pose === undefined) return undefined;
      if (kind.type !== 'player') {
        const texture = SKULL_TEXTURES[kind.type];
        const quads = bakeEntityModel(mobModel(kind.type), pose, { texture, renderType: 'cutout', pixels: pixels.get(texture) });
        return {
          part: {
            kind: 'cell',
            textures: [texture],
            emit(_cell: CellContext, out: QuadSink) {
              for (const quad of quads) out.quad(quad);
            },
          },
        };
      }
      const baked = new Map<string, CellQuad[]>();
      return {
        part: {
          kind: 'cell',
          textures: [],
          emit(cell: CellContext, out: QuadSink) {
            const texture = cell.blockEntity === undefined ? assetSkin(fallbackSkinTexture(undefined)) : skinOf.get(cell.blockEntity);
            if (texture === undefined) return; // not prepared
            let quads = baked.get(texture);
            if (quads === undefined) {
              quads = bakeEntityModel(PLAYER_HEAD_MODEL, pose, { texture, renderType: 'cutout', pixels: images.get(texture) });
              baked.set(texture, quads);
            }
            for (const quad of quads) out.quad(quad);
          },
        },
      };
    },
    async prepare(volume: BlockVolume) {
      const heads: [BlockEntity, HeadProfile | undefined, string | undefined][] = [];
      const requests = new Map<string, SkinRequest>();
      for (const [index, blockEntity] of volume.blockEntities) {
        if (skullKind(volume.states[volume.cells[index]!]!.name)?.type !== 'player') continue;
        const profile = readHeadProfile(blockEntity.nbt);
        const request = skinRequest(profile);
        const key = request === undefined ? undefined : requestKey(request);
        if (request !== undefined && key !== undefined && answered.get(key) === undefined) requests.set(key, request);
        heads.push([blockEntity, profile, key]);
      }
      const hasPlayerState = volume.states.some((state) => skullKind(state.name)?.type === 'player');
      if (heads.length === 0 && !hasPlayerState) return undefined;

      await fetchAll(requests);

      const used = new Map<string, RgbaImage>();
      const use = (id: string | undefined): void => {
        const image = id === undefined ? undefined : images.get(id);
        if (id !== undefined && image !== undefined) used.set(id, image);
      };
      if (hasPlayerState) use(assetSkin(fallbackSkinTexture(undefined))); // heads without a block entity
      for (const [blockEntity, profile, key] of heads) {
        const hash = key === undefined ? undefined : answered.get(key);
        const id = hash !== undefined ? fetchedSkinId(hash) : fallback(profile);
        if (id === undefined) continue;
        skinOf.set(blockEntity, id);
        use(id);
      }
      return used.size === 0 ? undefined : used;
    },
  };
}

