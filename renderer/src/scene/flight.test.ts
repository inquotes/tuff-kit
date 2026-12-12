import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { flyCamera, type FlightMotion } from './flight.ts';
import { frameView, viewOfPlacement, yawPitchOf } from './framing.ts';

const sphere = { center: [0, 0, 0] as const, radius: 5 };
const forward: FlightMotion = { forward: 1, right: 0, up: 0, speed: 8 };

describe('free flight', () => {
  it('turns right and down in place and clamps pitch without flipping', () => {
    const eye = new Vector3(0, 0, 10);
    const target = new Vector3();
    const angles = () => yawPitchOf(target.clone().sub(eye).toArray());
    flyCamera(eye, target, sphere.center, 100, { yaw: 90, pitch: 30 });
    expect(angles().yaw).toBeCloseTo(-90);
    expect(angles().pitch).toBeCloseTo(30);
    flyCamera(eye, target, sphere.center, 100, { yaw: 0, pitch: 100 });
    expect(angles().pitch).toBeCloseTo(89.99);
    flyCamera(eye, target, sphere.center, 100, { yaw: 0, pitch: -200 });
    expect(angles().pitch).toBeCloseTo(-89.99);
    expect(eye.toArray()).toEqual([0, 0, 10]);
  });

  it('flies straight through the center without reversing or outrunning the orbit pivot', () => {
    const eye = new Vector3(0, 0, 8);
    const target = new Vector3();
    for (let i = 0; i < 20; i++) {
      flyCamera(eye, target, sphere.center, 100, { motion: forward, seconds: 0.1 });
      expect(target.z).toBeLessThan(eye.z);
    }
    expect(eye.z).toBeCloseTo(-8);
  });

  it('moves along the gaze, strafes horizontally and rises vertically at a consistent speed', () => {
    const eye = new Vector3(0, 0, 0);
    const target = new Vector3(0, -1, -1);
    const move = (motion: FlightMotion) => flyCamera(eye, target, sphere.center, 100, { motion, seconds: 0.5 });
    move(forward);
    expect(eye.y).toBeCloseTo(-Math.sqrt(8));
    expect(eye.z).toBeCloseTo(eye.y);
    const start = eye.clone();
    move({ ...forward, forward: 0, right: 1, up: 1 });
    expect(eye.distanceTo(start)).toBeCloseTo(4);
    expect(eye.x).toBeCloseTo(Math.sqrt(8));
    expect(eye.y).toBeCloseTo(0);
    expect(eye.z).toBeCloseTo(start.z);
  });

  it('retains a saveable camera placement even far outside orbit range', () => {
    const eye = new Vector3(0, 0, 500);
    const target = new Vector3();
    flyCamera(eye, target, sphere.center, 100, { yaw: 10, pitch: 2 });
    expect(eye.distanceTo(target)).toBeCloseTo(100);
    const view = viewOfPlacement(
      { position: eye.toArray(), target: target.toArray(), projection: { kind: 'perspective', fov: 40 } },
      sphere, 1.5, { name: 'Flight', framing: { kind: 'fit-sphere', margin: 0.04 }, aspect: null },
    );
    const restored = frameView(view, sphere, 1.5);
    expect(eye.distanceTo(new Vector3(...restored.position))).toBeCloseTo(0);
    expect(target.distanceTo(new Vector3(...restored.target))).toBeCloseTo(0);
  });
});
