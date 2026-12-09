/**
 * Views: camera setups defined relative to the build, never in absolute
 * coordinates, so one View applies to any Schematic. Plain JSON-serialisable data.
 *
 * Angles follow Minecraft's F3 screen, so a View can be matched to an in-game
 * screenshot: yaw 0 faces south (+z), 90 west, 180 north, -90 east; pitch 90 looks
 * straight down, 0 is level, -90 straight up.
 */

export type ViewProjection =
  /** `fov` is the vertical field of view in degrees, as in Minecraft's FOV setting. */
  | { readonly kind: 'perspective'; readonly fov: number }
  | { readonly kind: 'orthographic' };

export type ProjectionKind = ViewProjection['kind'];

/**
 * How the content is framed. `fit-sphere` fits the content's bounding sphere, so the
 * framing doesn't change as the yaw turns (a turntable doesn't pulse). `margin` is
 * extra room as a fraction of the sphere's radius.
 */
export type ViewFraming = { readonly kind: 'fit-sphere'; readonly margin: number };

export interface View {
  readonly name: string;
  /** Degrees; the direction the camera faces. */
  readonly yaw: number;
  /** Degrees; positive looks down. */
  readonly pitch: number;
  readonly projection: ViewProjection;
  readonly framing: ViewFraming;
  /** Width / height of a Render from this View; `null` takes the shape of whatever it is drawn into. */
  readonly aspect: number | null;
  /**
   * How much closer than the framing rule the camera is: 1 (or absent) frames the build exactly as
   * `framing` says, 2 shows half as much. Build-relative, so it scales with the build.
   */
  readonly zoom?: number;
  /**
   * Where the camera looks, as an offset from the centre of the build's bounding sphere in units
   * of its radius (x east, y up, z south). Absent means the centre.
   */
  readonly target?: readonly [number, number, number];
}

/** The pitch of a true isometric projection: atan(1/√2). */
export const ISOMETRIC_PITCH = (Math.atan(1 / Math.SQRT2) * 180) / Math.PI;

export const DEFAULT_PERSPECTIVE: ViewProjection = { kind: 'perspective', fov: 40 };
export const ORTHOGRAPHIC: ViewProjection = { kind: 'orthographic' };
const DEFAULT_FRAMING: ViewFraming = { kind: 'fit-sphere', margin: 0.04 };

/**
 * The preset directions. The front of a build is taken to be its south face, so
 * "front" stands south of it facing north; the iso presets are named after the
 * corner the camera stands at.
 */
const PRESET_DIRECTIONS = [
  { name: 'front', yaw: 180, pitch: 0 },
  { name: 'back', yaw: 0, pitch: 0 },
  { name: 'left', yaw: -90, pitch: 0 },
  { name: 'right', yaw: 90, pitch: 0 },
  { name: 'top', yaw: 180, pitch: 90 },
  { name: 'iso-se', yaw: 135, pitch: ISOMETRIC_PITCH },
  { name: 'iso-sw', yaw: -135, pitch: ISOMETRIC_PITCH },
  { name: 'iso-nw', yaw: -45, pitch: ISOMETRIC_PITCH },
  { name: 'iso-ne', yaw: 45, pitch: ISOMETRIC_PITCH },
] as const;

export type PresetName = (typeof PRESET_DIRECTIONS)[number]['name'];

export const PRESET_NAMES: readonly PresetName[] = PRESET_DIRECTIONS.map((d) => d.name);

export const DEFAULT_VIEW_NAME: PresetName = 'iso-se';

export function presetView(name: PresetName, projection: ViewProjection = DEFAULT_PERSPECTIVE): View {
  const direction = PRESET_DIRECTIONS.find((d) => d.name === name)!;
  const suffix = projection.kind === 'orthographic' ? '-ortho' : '';
  return {
    name: `${direction.name}${suffix}`,
    yaw: direction.yaw,
    pitch: direction.pitch,
    projection,
    framing: DEFAULT_FRAMING,
    aspect: null,
  };
}

/** Every preset in perspective (`front`) and orthographic (`front-ortho`). */
export const BUILT_IN_VIEWS: readonly View[] = [
  ...PRESET_NAMES.map((name) => presetView(name)),
  ...PRESET_NAMES.map((name) => presetView(name, ORTHOGRAPHIC)),
];

export function builtInView(name: string): View | undefined {
  return BUILT_IN_VIEWS.find((view) => view.name === name);
}
