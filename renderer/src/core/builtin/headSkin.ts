/**
 * Player-head skins at load time: which skin each head shows, fetched through an injected
 * `SkinFetcher` (the Electron main process: network + disk cache) and cut down to the part a head
 * uses.
 *
 * Only the head region matters (head at texel 0,0, hat at 32,0, both 8×8×8 boxes; the same on
 * classic and slim skins), so a skin is kept as its top 64×16 texels. Downloaded skins go through
 * `SkinTextureDownloader.processLegacySkin` first: 64×32 legacy skins are accepted, the head
 * (0,0)–(32,16) is made opaque, and on a legacy skin a hat region with no pixel below alpha 128 is
 * cleared ("Notch transparency hack"). Other sizes are rejected, as the game does.
 *
 * Opening a Schematic waits for skins at most `SKIN_WAIT_MS` in total; heads whose skin hasn't
 * arrived by then show their default skin. The main process keeps downloading and caches what
 * arrives, so the next load has it.
 */

import { decodePng, decodeTexture, type RgbaImage } from '../atlas/png.ts';
import type { AssetSource } from '../types.ts';
import { defaultSkin, textureHash, uuidHex, type HeadProfile } from './headProfile.ts';

/** One skin lookup for the main process. At least one field is set. */
export interface SkinRequest {
  /** A texture hash on textures.minecraft.net (from the profile's `textures` property). */
  readonly hash?: string;
  /** 32 hex digits, no dashes. */
  readonly id?: string;
  readonly name?: string;
}

export interface SkinResponse {
  /** The skin PNG as Mojang serves it. */
  readonly png: Uint8Array;
  /** Its texture hash. */
  readonly hash: string;
}

/** Fetches a skin, from disk cache or network; resolves undefined when there is none or it fails. */
export type SkinFetcher = (request: SkinRequest) => Promise<SkinResponse | undefined>;

/** How long a load waits for skins, in total. */
export const SKIN_WAIT_MS = 1200;

/** The region of a skin a head uses: the top 64×16 texels. */
export const HEAD_SHEET: readonly [number, number] = [64, 16];

/** What to ask the main process for a profile; undefined when there is nothing to look up. */
export function skinRequest(profile: HeadProfile | undefined): SkinRequest | undefined {
  if (profile === undefined || profile.texture !== undefined) return undefined;
  const hash = profile.skinUrl !== undefined ? textureHash(profile.skinUrl) : undefined;
  if (hash !== undefined) return { hash };
  if (profile.skinUrl !== undefined) return undefined; // a URL on another host: never contacted
  if (profile.id !== undefined) return { id: uuidHex(profile.id) };
  if (profile.name !== undefined && /^[A-Za-z0-9_]{1,16}$/.test(profile.name)) return { name: profile.name };
  return undefined;
}

/**
 * `processLegacySkin`, then the top 64×16 texels. Undefined for images the game would discard
 * (not 64 wide, or not 32/64 tall).
 */
export function processSkin(image: RgbaImage): RgbaImage | undefined {
  if (image.width !== 64 || (image.height !== 32 && image.height !== 64)) return undefined;
  const legacy = image.height === 32;
  const [w, h] = HEAD_SHEET;
  const pixels = image.pixels.slice(0, w * h * 4);
  // setNoAlpha(0, 0, 32, 16): the head is opaque.
  for (let y = 0; y < 16; y++) for (let x = 0; x < 32; x++) pixels[(y * w + x) * 4 + 3] = 255;
  if (legacy) {
    // doNotchTransparencyHack(32, 0, 64, 32): a hat with no transparent pixel is cleared (only its top 16 rows are kept here).
    let anyTransparent = false;
    for (let y = 0; y < 32 && !anyTransparent; y++) for (let x = 32; x < 64; x++) if (image.pixels[(y * 64 + x) * 4 + 3]! < 128) anyTransparent = true;
    if (!anyTransparent) for (let y = 0; y < 16; y++) for (let x = 32; x < 64; x++) pixels.fill(0, (y * w + x) * 4, (y * w + x) * 4 + 4);
  }
  return { width: w, height: h, pixels };
}

/** A skin texture from the asset stack, cut to the head region (no processing: the game uses jar skins as they are). */
export function headRegion(assets: AssetSource, textureId: string): RgbaImage | undefined {
  let image: RgbaImage | undefined;
  try {
    image = decodeTexture(assets, textureId);
  } catch {
    return undefined;
  }
  if (image === undefined || image.width !== 64 || image.height < 16) return undefined;
  const [w, h] = HEAD_SHEET;
  return { width: w, height: h, pixels: image.pixels.slice(0, w * h * 4) };
}

/** Decodes and processes a fetched skin; undefined when it isn't a usable skin. */
export function decodeSkin(png: Uint8Array): RgbaImage | undefined {
  try {
    return processSkin(decodePng(png));
  } catch {
    return undefined;
  }
}

/** The texture a profile falls back to (its resource-pack texture, else the default skin by UUID). */
export function fallbackSkinTexture(profile: HeadProfile | undefined): string {
  return profile?.texture ?? defaultSkin(profile);
}

/** Resolves after `ms` with undefined (a timer that never rejects). */
export function delay(ms: number): Promise<undefined> {
  return new Promise((resolve) => setTimeout(() => resolve(undefined), ms));
}
