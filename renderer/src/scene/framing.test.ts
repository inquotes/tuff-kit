import { describe, expect, it } from 'vitest';
import {
  facing,
  frameView,
  orthographicFitHalfHeight,
  orthographicToPerspective,
  perspectiveFitDistance,
  perspectiveToOrthographic,
  yawPitchOf,
  type Vec3,
} from './framing.ts';
import { BUILT_IN_VIEWS, ISOMETRIC_PITCH, ORTHOGRAPHIC, presetView, type View } from './view.ts';

const close = (actual: Vec3, expected: Vec3): void => {
  actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, 6));
};

const distance = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Angle (radians) between the view axis and the direction to a point, from the camera. */
const angleTo = (position: Vec3, target: Vec3, point: Vec3): number => {
  const axis = [target[0] - position[0], target[1] - position[1], target[2] - position[2]];
  const toPoint = [point[0] - position[0], point[1] - position[1], point[2] - position[2]];
  const dot = axis[0]! * toPoint[0]! + axis[1]! * toPoint[1]! + axis[2]! * toPoint[2]!;
  return Math.acos(dot / (Math.hypot(...axis) * Math.hypot(...toPoint)));
};

describe('facing', () => {
  it('follows Minecraft yaw: 0 south, 90 west, 180 north, -90 east', () => {
    close(facing(0, 0), [0, 0, 1]);
    close(facing(90, 0), [-1, 0, 0]);
    close(facing(180, 0), [0, 0, -1]);
    close(facing(-90, 0), [1, 0, 0]);
  });

  it('looks down for positive pitch, and never exactly along the pole', () => {
    const down = facing(180, 90);
    expect(down[1]).toBeLessThan(-0.9999);
    expect(down[2]).toBeLessThan(0); // still leaning north, so "up" on screen is north
  });

  it('is inverted by yawPitchOf', () => {
    const { yaw, pitch } = yawPitchOf(facing(135, ISOMETRIC_PITCH));
    expect(yaw).toBeCloseTo(135, 6);
    expect(pitch).toBeCloseTo(ISOMETRIC_PITCH, 6);
  });
});

describe('frameView', () => {
  const sphere = { center: [5, 3, -2] as Vec3, radius: 10 };

  it('aims at the sphere centre from the side the View faces from', () => {
    const placement = frameView(presetView('front'), sphere, 16 / 9);
    close(placement.target, sphere.center);
    // "front" faces north, so the camera stands south (+z) of the build.
    expect(placement.position[2]).toBeGreaterThan(sphere.center[2]);
    expect(placement.position[0]).toBeCloseTo(5, 6);
  });

  it('puts the iso-se camera south-east of and above the build', () => {
    const { position } = frameView(presetView('iso-se'), sphere, 1);
    expect(position[0]).toBeGreaterThan(5);
    expect(position[1]).toBeGreaterThan(3);
    expect(position[2]).toBeGreaterThan(-2);
  });

  it('keeps the same distance whatever the yaw (a turntable does not pulse)', () => {
    const distances = [0, 37, 90, 211].map((yaw) => {
      const view: View = { ...presetView('iso-se'), yaw };
      return distance(frameView(view, sphere, 1.6).position, sphere.center);
    });
    for (const d of distances) expect(d).toBeCloseTo(distances[0]!, 9);
  });

  it('fits the sphere plus margin exactly in the narrower perspective FOV', () => {
    const view = presetView('iso-se'); // fov 40
    for (const aspect of [0.5, 1, 2]) {
      const { position, target } = frameView(view, sphere, aspect);
      const d = distance(position, target);
      const halfAngle = Math.asin((sphere.radius * (1 + view.framing.margin)) / d);
      const halfV = (40 * Math.PI) / 360;
      const halfH = Math.atan(Math.tan(halfV) * aspect);
      expect(halfAngle).toBeCloseTo(Math.min(halfV, halfH), 9);
    }
  });

  it('places the sphere edge on the frame edge (not inside the camera)', () => {
    const { position, target } = frameView(presetView('front'), sphere, 1);
    const edge: Vec3 = [target[0], target[1] + sphere.radius, target[2]];
    expect(angleTo(position, target, edge)).toBeLessThan((20 * Math.PI) / 180);
  });

  it('fits the sphere in an orthographic frame of either shape', () => {
    const view = presetView('iso-se', ORTHOGRAPHIC);
    const r = sphere.radius * (1 + view.framing.margin);
    const wide = frameView(view, sphere, 2).projection;
    const tall = frameView(view, sphere, 0.5).projection;
    expect(wide).toEqual({ kind: 'orthographic', halfHeight: r });
    expect(tall.kind === 'orthographic' && tall.halfHeight * 0.5).toBeCloseTo(r, 9);
  });

  it('keeps an orthographic camera outside the content', () => {
    const { position, target } = frameView(presetView('top', ORTHOGRAPHIC), sphere, 1);
    expect(distance(position, target)).toBeGreaterThan(sphere.radius);
  });

  it('gives empty content a usable frame', () => {
    const placement = frameView(presetView('front'), { center: [0, 0, 0], radius: 0 }, 1);
    expect(distance(placement.position, placement.target)).toBeGreaterThan(0);
  });
});

describe('projection switching', () => {
  it('round-trips between perspective distance and orthographic half-height', () => {
    const h = perspectiveToOrthographic(30, 40);
    expect(orthographicToPerspective(h, 40)).toBeCloseTo(30, 9);
  });

  it('matches the fit rules: same visible height at the target', () => {
    const d = perspectiveFitDistance(10, 40, 2);
    expect(perspectiveToOrthographic(d, 40)).toBeGreaterThanOrEqual(orthographicFitHalfHeight(10, 2));
  });
});

describe('built-in Views', () => {
  it('have unique names and survive JSON', () => {
    const names = BUILT_IN_VIEWS.map((v) => v.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain('iso-se');
    expect(names).toContain('top-ortho');
    expect(JSON.parse(JSON.stringify(BUILT_IN_VIEWS))).toEqual(BUILT_IN_VIEWS);
  });
});
