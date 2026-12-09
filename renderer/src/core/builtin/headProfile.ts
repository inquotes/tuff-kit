/**
 * The profile on a player head's block entity, and the default skin the game falls back to.
 *
 * 26.x (since 1.21.9) stores `profile` exactly as the `minecraft:profile` component: a string (a
 * player name) or `{ name?, id?: int[4], properties?: [{ name: "textures", value, signature? }],
 * texture?, model? }` (`texture` names a skin inside the resource packs, `model` is `wide` or
 * `slim`). 1.20.5–1.21.8 wrote `profile: { name?, id?, properties? }`; earlier saves
 * `SkullOwner: { Id: int[4] | "uuid", Name, Properties: { textures: [{ Value, Signature? }] } }` or
 * a plain name. The `textures` property value is base64 JSON whose `textures.SKIN.url` points at
 * `textures.minecraft.net`.
 *
 * Default skins (`DefaultPlayerSkin`): with no profile, slim Steve; otherwise
 * `DEFAULT_SKINS[floorMod(uuid.hashCode(), 18)]` over slim then wide {alex, ari, efe, kai,
 * makena, noor, steve, sunny, zuri}, where a profile without an id takes the offline-player UUID
 * of its name (`UUIDUtil.createOfflinePlayerUUID`, an MD5 name-based UUID) and one with neither
 * takes the nil UUID.
 */

import type { NbtCompound, NbtValue } from '../types.ts';
import { isCompound } from '../nbt/index.ts';

export interface HeadProfile {
  readonly name?: string;
  /** The UUID as four signed 32-bit ints, most significant first (NBT's int-array form). */
  readonly id?: readonly [number, number, number, number];
  /** `textures.SKIN.url` from the `textures` property. */
  readonly skinUrl?: string;
  /** A skin texture from the resource packs (`minecraft:entity/player/wide/steve`). */
  readonly texture?: string;
  readonly model?: 'wide' | 'slim';
}

/** Reads a player head's profile; undefined when the block entity has none. */
export function readHeadProfile(nbt: NbtCompound): HeadProfile | undefined {
  const profile = nbt['profile'] ?? nbt['SkullOwner'] ?? nbt['ExtraType'];
  if (profile === undefined) return undefined;
  if (typeof profile === 'string') return profile === '' ? undefined : { name: profile };
  if (!isCompound(profile)) return undefined;

  const out: { -readonly [K in keyof HeadProfile]: HeadProfile[K] } = {};
  const name = profile['name'] ?? profile['Name'];
  if (typeof name === 'string' && name !== '') out.name = name;
  const id = uuidInts(profile['id'] ?? profile['Id']);
  if (id !== undefined) out.id = id;
  const value = texturesValue(profile['properties'] ?? profile['Properties']);
  if (value !== undefined) {
    const decoded = decodeTexturesValue(value);
    if (decoded?.url !== undefined) out.skinUrl = decoded.url;
    if (decoded?.slim) out.model = 'slim';
  }
  const texture = profile['texture'];
  if (typeof texture === 'string' && texture !== '') out.texture = texture.includes(':') ? texture : `minecraft:${texture}`;
  const model = profile['model'];
  if (model === 'wide' || model === 'slim') out.model = model;
  return out;
}


/** The `textures` property's value from a property list (`[{name, value}]`) or map (`{textures: [{Value}]}`). */
function texturesValue(properties: NbtValue | undefined): string | undefined {
  if (Array.isArray(properties)) {
    for (const p of properties) {
      if (isCompound(p) && (p['name'] === 'textures' || p['Name'] === 'textures')) {
        const v = p['value'] ?? p['Value'];
        if (typeof v === 'string') return v;
      }
    }
    return undefined;
  }
  if (isCompound(properties)) {
    const list = properties['textures'];
    if (Array.isArray(list)) {
      for (const p of list) {
        if (isCompound(p)) {
          const v = p['Value'] ?? p['value'];
          if (typeof v === 'string') return v;
        }
      }
    }
  }
  return undefined;
}

/** Decodes a `textures` property value (base64 JSON). */
export function decodeTexturesValue(value: string): { url?: string; slim: boolean } | undefined {
  try {
    const json = JSON.parse(new TextDecoder().decode(base64Bytes(value))) as { textures?: { SKIN?: { url?: unknown; metadata?: { model?: unknown } } } };
    const skin = json.textures?.SKIN;
    return { ...(typeof skin?.url === 'string' ? { url: skin.url } : {}), slim: skin?.metadata?.model === 'slim' };
  } catch {
    return undefined;
  }
}

function base64Bytes(value: string): Uint8Array {
  const binary = atob(value.replace(/[\s]/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** A UUID from NBT: an int array of 4, or a string with or without dashes. */
export function uuidInts(value: NbtValue | undefined): [number, number, number, number] | undefined {
  if (value instanceof Int32Array && value.length === 4) return [value[0]!, value[1]!, value[2]!, value[3]!];
  if (Array.isArray(value) && value.length === 4 && value.every((v) => typeof v === 'number')) return value.map((v) => (v as number) | 0) as [number, number, number, number];
  if (typeof value === 'string') {
    const hex = value.replace(/-/g, '');
    if (!/^[0-9a-fA-F]{32}$/.test(hex)) return undefined;
    return [0, 8, 16, 24].map((i) => parseInt(hex.slice(i, i + 8), 16) | 0) as [number, number, number, number];
  }
  return undefined;
}

/** 32 lower-case hex digits. */
export function uuidHex(id: readonly [number, number, number, number]): string {
  return id.map((v) => (v >>> 0).toString(16).padStart(8, '0')).join('');
}

/** `UUID.hashCode()`: the xor of its four 32-bit words. */
export function uuidHash(id: readonly [number, number, number, number]): number {
  return id[0] ^ id[1] ^ id[2] ^ id[3];
}

/** `UUIDUtil.createOfflinePlayerUUID`: `UUID.nameUUIDFromBytes("OfflinePlayer:" + name)`. */
export function offlinePlayerUuid(name: string): [number, number, number, number] {
  const digest = md5(new TextEncoder().encode(`OfflinePlayer:${name}`));
  digest[6] = (digest[6]! & 0x0f) | 0x30;
  digest[8] = (digest[8]! & 0x3f) | 0x80;
  const view = new DataView(digest.buffer);
  return [view.getInt32(0), view.getInt32(4), view.getInt32(8), view.getInt32(12)];
}

const SKIN_NAMES = ['alex', 'ari', 'efe', 'kai', 'makena', 'noor', 'steve', 'sunny', 'zuri'];
/** `DefaultPlayerSkin.DEFAULT_SKINS`, as texture IDs. */
export const DEFAULT_SKINS: readonly string[] = [
  ...SKIN_NAMES.map((n) => `minecraft:entity/player/slim/${n}`),
  ...SKIN_NAMES.map((n) => `minecraft:entity/player/wide/${n}`),
];

/** The default skin texture the game shows for a profile (or for no profile). */
export function defaultSkin(profile: HeadProfile | undefined): string {
  if (profile === undefined) return DEFAULT_SKINS[6]!;
  const id = profile.id ?? (profile.name !== undefined ? offlinePlayerUuid(profile.name) : ([0, 0, 0, 0] as const));
  const n = DEFAULT_SKINS.length;
  return DEFAULT_SKINS[((uuidHash(id) % n) + n) % n]!;
}

/** The Mojang texture hash in a `textures.minecraft.net/texture/<hash>` URL; undefined for other hosts. */
export function textureHash(url: string): string | undefined {
  const match = /^https?:\/\/textures\.minecraft\.net\/texture\/([0-9a-fA-F]{1,128})$/.exec(url);
  return match?.[1]?.toLowerCase();
}

/** A key that names the skin a profile shows, stable across loads: the texture hash, else the id, else the name. */
export function profileKey(profile: HeadProfile | undefined): string {
  if (profile === undefined) return 'default';
  if (profile.texture !== undefined) return `res-${profile.texture.replace(/[^a-z0-9_.-]/gi, '_')}`;
  const hash = profile.skinUrl !== undefined ? textureHash(profile.skinUrl) : undefined;
  if (hash !== undefined) return hash;
  if (profile.id !== undefined) return `id-${uuidHex(profile.id)}`;
  if (profile.name !== undefined) return `name-${profile.name.toLowerCase()}`;
  return 'nil';
}

// ---------------------------------------------------------------------------
// MD5 (RFC 1321), for offline-player UUIDs
// ---------------------------------------------------------------------------

const S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) | 0);

export function md5(message: Uint8Array): Uint8Array {
  const length = message.length;
  const padded = new Uint8Array((((length + 8) >> 6) + 1) * 64);
  padded.set(message);
  padded[length] = 0x80;
  const bits = length * 8;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, bits >>> 0, true);
  view.setUint32(padded.length - 4, Math.floor(bits / 2 ** 32), true);
  let a0 = 0x67452301 | 0;
  let b0 = 0xefcdab89 | 0;
  let c0 = 0x98badcfe | 0;
  let d0 = 0x10325476 | 0;
  const m = new Int32Array(16);
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) m[i] = view.getInt32(offset + i * 4, true);
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i++) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }
      f = (f + a + K[i]! + m[g]!) | 0;
      a = d;
      d = c;
      c = b;
      b = (b + ((f << S[i]!) | (f >>> (32 - S[i]!)))) | 0;
    }
    a0 = (a0 + a) | 0;
    b0 = (b0 + b) | 0;
    c0 = (c0 + c) | 0;
    d0 = (d0 + d) | 0;
  }
  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setInt32(0, a0, true);
  outView.setInt32(4, b0, true);
  outView.setInt32(8, c0, true);
  outView.setInt32(12, d0, true);
  return out;
}
