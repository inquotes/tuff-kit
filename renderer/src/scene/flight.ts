import { Vector3 } from 'three';
import { facing, yawPitchOf, type Vec3 } from './framing.ts';

export interface FlightMotion {
  readonly forward: number;
  readonly right: number;
  readonly up: number;
  /** Blocks per second, independent of how many directions are held. */
  readonly speed: number;
}

/** Turn in place (degrees) or move freely along the gaze, across it and vertically. */
export function flyCamera(
  position: Vector3,
  target: Vector3,
  center: Vec3,
  maxDistance: number,
  input: { yaw: number; pitch: number } | { motion: FlightMotion; seconds: number },
): void {
  let gaze = target.clone().sub(position).normalize();
  if ('motion' in input) {
    const { forward, right, up, speed } = input.motion;
    const step = new Vector3(-gaze.z, 0, gaze.x).normalize().multiplyScalar(right).addScaledVector(gaze, forward);
    step.y += up;
    position.addScaledVector(step.normalize(), speed * input.seconds);
  } else {
    const { yaw, pitch } = yawPitchOf(gaze.toArray());
    gaze = new Vector3(...facing(yaw + input.yaw, pitch + input.pitch));
  }

  // Keep an orbit pivot on the sight line, near the build when looking at it.
  // Only the pivot distance is bounded. The eye can pass through or beyond the build.
  const depth = new Vector3(...center).sub(position).dot(gaze);
  target.copy(position).addScaledVector(gaze, Math.min(maxDistance, Math.max(2, depth)));
}
