/**
 * Camera placement maths for Views. Plain numbers, no Three.js, so it is unit-tested
 * directly.
 */

import type { View } from './view.ts';

export type Vec3 = readonly [number, number, number];

export interface Sphere {
  readonly center: Vec3;
  readonly radius: number;
}

export type PlacedProjection =
  | { readonly kind: 'perspective'; readonly fov: number }
  /** Half the visible height in blocks; the width follows from the aspect. */
  | { readonly kind: 'orthographic'; readonly halfHeight: number };

export interface CameraPlacement {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly projection: PlacedProjection;
}

/** Keeps the camera off the exact pole, where "up" is undefined for lookAt and orbiting. */
const MAX_PITCH = 89.99;
/** Content smaller than this (an empty Schematic) is framed as if it had this radius. */
const MIN_RADIUS = 0.5;

const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;
const toDegrees = (radians: number): number => (radians * 180) / Math.PI;

/** Unit vector the camera faces for a Minecraft yaw and pitch, in degrees. */
export function facing(yaw: number, pitch: number): Vec3 {
  const y = toRadians(yaw);
  const p = toRadians(Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch)));
  return [-Math.sin(y) * Math.cos(p), -Math.sin(p), Math.cos(y) * Math.cos(p)];
}

/** Minecraft yaw and pitch, in degrees, of a facing vector (inverse of `facing`). */
export function yawPitchOf(direction: Vec3): { yaw: number; pitch: number } {
  const [x, y, z] = direction;
  const length = Math.hypot(x, y, z);
  return { yaw: toDegrees(Math.atan2(-x, z)), pitch: toDegrees(Math.asin(-y / length)) };
}

/**
 * Distance at which a perspective camera sees a sphere of `radius` exactly, given its
 * vertical FOV (degrees) and aspect: the sphere must fit the narrower of the two FOVs.
 */
export function perspectiveFitDistance(radius: number, fov: number, aspect: number): number {
  const halfVertical = toRadians(fov) / 2;
  const halfHorizontal = Math.atan(Math.tan(halfVertical) * aspect);
  return radius / Math.sin(Math.min(halfVertical, halfHorizontal));
}

/** Orthographic half-height that shows a sphere of `radius` exactly at this aspect. */
export function orthographicFitHalfHeight(radius: number, aspect: number): number {
  return aspect >= 1 ? radius : radius / aspect;
}

/** Orthographic half-height showing what a perspective camera sees at its target. */
export function perspectiveToOrthographic(distance: number, fov: number): number {
  return distance * Math.tan(toRadians(fov) / 2);
}

/** Perspective distance at which the target plane shows what an orthographic half-height does. */
export function orthographicToPerspective(halfHeight: number, fov: number): number {
  return halfHeight / Math.tan(toRadians(fov) / 2);
}

/** Where an orthographic camera stands: far enough that the whole sphere is in front of it. */
export function orthographicStandoff(radius: number): number {
  return 2 * Math.max(radius, MIN_RADIUS) + 1;
}

/** Places a camera for `view` around `sphere`, for an output of the given aspect (width / height). */
export function frameView(view: View, sphere: Sphere, aspect: number): CameraPlacement {
  const base = Math.max(sphere.radius, MIN_RADIUS);
  const radius = base * (1 + view.framing.margin);
  const zoom = view.zoom !== undefined && view.zoom > 0 && Number.isFinite(view.zoom) ? view.zoom : 1;
  const direction = facing(view.yaw, view.pitch);
  const offset = view.target ?? [0, 0, 0];
  const target: Vec3 = [
    sphere.center[0] + offset[0] * base,
    sphere.center[1] + offset[1] * base,
    sphere.center[2] + offset[2] * base,
  ];
  const back = (distance: number): Vec3 => [
    target[0] - direction[0] * distance,
    target[1] - direction[1] * distance,
    target[2] - direction[2] * distance,
  ];

  if (view.projection.kind === 'perspective') {
    const { fov } = view.projection;
    return { position: back(perspectiveFitDistance(radius, fov, aspect) / zoom), target, projection: { kind: 'perspective', fov } };
  }
  const offsetLength = Math.hypot(offset[0], offset[1], offset[2]) * base;
  return {
    position: back(orthographicStandoff(radius) + offsetLength),
    target,
    projection: { kind: 'orthographic', halfHeight: orthographicFitHalfHeight(radius, aspect) / zoom },
  };
}

/**
 * The View that reproduces a camera placement around `sphere` at this aspect: the inverse of
 * `frameView`. Direction, projection, zoom and target come out relative to the build, so applying
 * the View to a bigger or smaller build frames it the same way.
 */
export function viewOfPlacement(
  placement: CameraPlacement,
  sphere: Sphere,
  aspect: number,
  rest: Pick<View, 'name' | 'framing' | 'aspect'>,
): View {
  const base = Math.max(sphere.radius, MIN_RADIUS);
  const radius = base * (1 + rest.framing.margin);
  const [px, py, pz] = placement.position;
  const [tx, ty, tz] = placement.target;
  const { yaw, pitch } = yawPitchOf([tx - px, ty - py, tz - pz]);
  const target: [number, number, number] = [
    (tx - sphere.center[0]) / base,
    (ty - sphere.center[1]) / base,
    (tz - sphere.center[2]) / base,
  ];
  let zoom: number;
  let projection: View['projection'];
  if (placement.projection.kind === 'perspective') {
    const { fov } = placement.projection;
    projection = { kind: 'perspective', fov };
    zoom = perspectiveFitDistance(radius, fov, aspect) / Math.hypot(tx - px, ty - py, tz - pz);
  } else {
    projection = { kind: 'orthographic' };
    zoom = orthographicFitHalfHeight(radius, aspect) / placement.projection.halfHeight;
  }
  return { ...rest, yaw, pitch, projection, zoom, target };
}

/**
 * The projection for a Render of `toAspect` that contains everything a camera of `fromAspect`
 * shows: same position and direction, the field of view widened in whichever direction the shapes
 * differ (never narrowed), so nothing seen on screen is cropped out of the Render.
 */
export function containProjection(projection: PlacedProjection, fromAspect: number, toAspect: number): PlacedProjection {
  if (!(toAspect < fromAspect)) return projection;
  const grow = fromAspect / toAspect;
  if (projection.kind === 'orthographic') return { kind: 'orthographic', halfHeight: projection.halfHeight * grow };
  const half = Math.atan(Math.tan(toRadians(projection.fov) / 2) * grow);
  return { kind: 'perspective', fov: toDegrees(2 * half) };
}
