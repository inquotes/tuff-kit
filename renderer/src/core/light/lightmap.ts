/**
 * The game's lightmap at noon with default video settings: the colour a vertex lit by a
 * (block, sky) light pair is multiplied by. 26.3 renders a 16×16 lightmap texture each frame
 * from these terms and terrain samples it with linear filtering at `level / 16 + 0.5 / 16`, so
 * fractional levels (from smooth lighting) blend between neighbouring texels.
 *
 * How 26.3 lights a terrain vertex (`vertex colour = tint × shade × ao × lightmap(block, sky)`):
 *
 * - Light pair of a cell: its sky and block levels, block raised to the state's own emission.
 *   States with `BlockLight.emissive` (magma, active sculk sensors) use (15, 15).
 * - Directional shade: down 0.5, up 1, north/south 0.8, west/east 0.6 (the model can turn it off
 *   per face with `shade: false`).
 * - Flat lighting (smooth lighting off, or the model has `ambientocclusion: false`, or the block
 *   emits light): the whole face takes one pair: from the neighbour across the face when the face
 *   lies on the block boundary or the block is a full cube, else from the block's own cell.
 * - Smooth lighting and AO (default): per face, P is the neighbour cell across the face if the
 *   face lies on the block boundary (or the block is a full cube), else the block's own cell. The
 *   four edge cells P + c0..c3 around the face (c0..c3 per face: down W E N S; up E W N S; north
 *   U D E W; south W E D U; west U D N S; east D U N S) give a pair and an AO shade each (0.2 for
 *   `solid` or dimming blocks per `BlockLight.shade`, else 1). A corner cell P + ca + cb is read
 *   only if the cell beyond either adjoining edge in the face's direction is non-`solid`;
 *   otherwise it copies edge c0 (a game quirk: always c0). The centre takes the pair of the
 *   neighbour across the face (of the block's own cell when the face is inset and that neighbour
 *   is solid) and P's shade.
 * - Each vertex: AO = mean of its two edge shades, its corner shade and the centre shade. Light
 *   = mean of the same four pairs, each channel separately, except that when the centre has
 *   sky or block above 2 any pair that is (0, 0) counts as the centre, and any with sky 0 takes
 *   the centre's sky. Inset faces interpolate the four vertex values bilinearly at their corners.
 * - The fragment then samples the lightmap at the (fractional) pair: `lightmapColor` here.
 */
export interface LightmapOptions {
  /** The Brightness slider, 0 (Moody) to 1 (Bright). Default 0.5. */
  readonly gamma?: number;
  /** Torch flicker added to the block-light factor; it wanders near 0. Default 0. */
  readonly flicker?: number;
}

export type Rgb = readonly [r: number, g: number, b: number];

const AMBIENT = 10 / 255;
const BLOCK_TINT: Rgb = [1, 216 / 255, 140 / 255];
const BLOCK_FACTOR = 1.4;
const SKY_FACTOR = 1; // the day timeline's sky light factor at noon; the sky colour is white

const brightness = (level: number): number => level / (4 - 3 * level);

/**
 * Lightmap colour, each channel 0–1, for block and sky light levels 0–15. Fractional levels
 * blend the four nearest whole-level texels bilinearly, as the texture sampler does.
 */
export function lightmapColor(blockLevel: number, skyLevel: number, options: LightmapOptions = {}): Rgb {
  const b = Math.min(15, Math.max(0, blockLevel));
  const s = Math.min(15, Math.max(0, skyLevel));
  const b0 = Math.floor(b), s0 = Math.floor(s);
  const fb = b - b0, fs = s - s0;
  const b1 = Math.min(15, b0 + 1), s1 = Math.min(15, s0 + 1);
  const c00 = lightmapTexel(b0, s0, options), c10 = lightmapTexel(b1, s0, options);
  const c01 = lightmapTexel(b0, s1, options), c11 = lightmapTexel(b1, s1, options);
  const mix = (k: number): number =>
    (c00[k]! * (1 - fb) + c10[k]! * fb) * (1 - fs) + (c01[k]! * (1 - fb) + c11[k]! * fb) * fs;
  return [mix(0), mix(1), mix(2)];
}

/** One lightmap texel: the colour for whole light levels. */
export function lightmapTexel(blockLevel: number, skyLevel: number, options: LightmapOptions = {}): Rgb {
  const gamma = options.gamma ?? 0.5;
  const b = blockLevel / 15;
  const s = skyLevel / 15;
  const sky = brightness(s) * SKY_FACTOR;
  const block = brightness(b) * (BLOCK_FACTOR + (options.flicker ?? 0));
  // Warm at middling levels, near white when dim or bright.
  const white = 0.9 * (2 * b - 1) ** 2;
  const rgb = BLOCK_TINT.map((t) => clamp01(AMBIENT + sky + (t + (1 - t) * white) * block));
  const m = Math.max(rgb[0]!, rgb[1]!, rgb[2]!);
  const lift = m > 0 ? (1 - (1 - m) ** 4) / m : 0;
  const [r, g, bl] = rgb.map((c) => c + (c * lift - c) * gamma) as [number, number, number];
  return [r, g, bl];
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
