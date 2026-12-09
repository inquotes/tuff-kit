/**
 * The 16 dye colours as 26.3's `DyeColor` defines them: the texture-diffuse colour (banner and
 * shield pattern layers, sheep, beds…) and the text colour (sign text), both 0xRRGGBB. Checked
 * against `DyeColor.<clinit>` in the 26.3 client jar.
 */

export type DyeName =
  | 'white'
  | 'orange'
  | 'magenta'
  | 'light_blue'
  | 'yellow'
  | 'lime'
  | 'pink'
  | 'gray'
  | 'light_gray'
  | 'cyan'
  | 'purple'
  | 'blue'
  | 'brown'
  | 'green'
  | 'red'
  | 'black';

interface Dye {
  /** `DyeColor.getTextureDiffuseColor`. */
  readonly diffuse: number;
  /** `DyeColor.getTextColor`. */
  readonly text: number;
}

export const DYES: Readonly<Record<DyeName, Dye>> = {
  white: { diffuse: 0xf9fffe, text: 0xffffff },
  orange: { diffuse: 0xf9801d, text: 0xff681f },
  magenta: { diffuse: 0xc74ebd, text: 0xff00ff },
  light_blue: { diffuse: 0x3ab3da, text: 0x9ac0cd },
  yellow: { diffuse: 0xfed83d, text: 0xffff00 },
  lime: { diffuse: 0x80c71f, text: 0xbfff00 },
  pink: { diffuse: 0xf38baa, text: 0xff69b4 },
  gray: { diffuse: 0x474f52, text: 0x808080 },
  light_gray: { diffuse: 0x9d9d97, text: 0xd3d3d3 },
  cyan: { diffuse: 0x169c9c, text: 0x00ffff },
  purple: { diffuse: 0x8932b8, text: 0xa020f0 },
  blue: { diffuse: 0x3c44aa, text: 0x0000ff },
  brown: { diffuse: 0x835432, text: 0x8b4513 },
  green: { diffuse: 0x5e7c16, text: 0x00ff00 },
  red: { diffuse: 0xb02e26, text: 0xff0000 },
  black: { diffuse: 0x1d1d21, text: 0x000000 },
};

/** Dye names in `DyeColor` id order (0 = white … 15 = black), as pre-1.20.5 saves number them. */
export const DYE_ORDER: readonly DyeName[] = Object.keys(DYES) as DyeName[];

/** A dye by name (`red`, `minecraft:red`) or legacy numeric id; undefined when unknown. */
export function dyeOf(value: unknown): DyeName | undefined {
  if (typeof value === 'number') return DYE_ORDER[value];
  if (typeof value !== 'string') return undefined;
  const name = value.startsWith('minecraft:') ? value.slice(10) : value;
  return name in DYES ? (name as DyeName) : undefined;
}
