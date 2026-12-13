import { BoxGeometry, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { lakeCamera, LAKE_LEVEL, photoCamera, defaultTilt } from './photograph.ts';
import { defaultPhoto } from '../core/photo.ts';

describe('landscape portrait', () => {
  it('lines up the mirrored shoreline even with rotation, zoom and an off-centre lens', () => {
    const size = [20, 12, 10] as const;
    const box = new BoxGeometry(...size);
    const settings = { ...defaultPhoto(size), orbit: -29, rotation: 90, zoom: 112, panX: 13, panY: -9 };
    const camera = photoCamera([box], size, 2 / 3, 7, settings);
    const reflected = lakeCamera(camera);
    for (const point of [new Vector3(6, LAKE_LEVEL, 9), new Vector3(-8, 7, 2)]) {
      const mirror = point.clone().project(reflected);
      const image = point.clone().setY(2 * LAKE_LEVEL - point.y).project(camera);
      expect(mirror.x).toBeCloseTo(image.x, 6);
      expect(mirror.y).toBeCloseTo(-image.y, 6);
    }
    box.dispose();
  });

  it('applies world rotation, zoom and portrait shifts in screen space', () => {
    const size = [10, 10, 10] as const;
    const box = new BoxGeometry(...size);
    const settings = { ...defaultPhoto(size), orbit: 90, rotation: 90, fov: 52 };
    const first = photoCamera([box], size, 2 / 3, 8, settings);
    expect(first.position.x).toBeCloseTo(0);
    expect(first.position.z).toBeGreaterThan(0);
    expect(first.fov).toBe(52);
    const second = photoCamera([box], size, 2 / 3, 8, { ...settings, zoom: 150, panX: 5, panY: -10 });
    const point = new Vector3(4, 2, -3);
    const before = point.clone().project(first);
    const after = point.project(second);
    expect(after.x).toBeCloseTo(before.x * 1.5 + .1);
    expect(after.y).toBeCloseTo(before.y * 1.5 + .2);
    box.dispose();
  });

  it('keeps a shallow angle even for wide or low buildings', () => {
    expect(defaultTilt([16, 16, 16])).toBe(5);
    expect(defaultTilt([51, 24, 22])).toBe(6);
    expect(defaultTilt([51, 13, 48])).toBe(10);
    expect(defaultTilt([64, 1, 64])).toBe(10);
  });

  it.each([2, 14, 28])('honours a %i° manual tilt and keeps the whole build in frame', (pitch) => {
    const box = new BoxGeometry(51, 13, 48).translate(25.5, 6.5, 24);
    const camera = photoCamera([box], [51, 13, 48], 2 / 3, pitch);
    const direction = camera.getWorldDirection(new Vector3());
    expect(-Math.asin(direction.y) * 180 / Math.PI).toBeCloseTo(pitch);
    const positions = box.getAttribute('position');
    for (let i = 0; i < positions.count; i++) {
      const p = new Vector3().fromBufferAttribute(positions, i).project(camera);
      expect(Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z))).toBeLessThan(1);
    }
    box.dispose();
  });

  it.each([[16, 16, 16], [51, 13, 48], [4, 52, 7], [64, 64, 64]])('frames all corners of a %i × %i × %i build', (w, h, d) => {
    const box = new BoxGeometry(w, h, d).translate(w / 2, h / 2, d / 2);
    const camera = photoCamera([box], [w, h, d], 2 / 3);
    const points = box.getAttribute('position');
    let extent = 0;
    for (let i = 0; i < points.count; i++) {
      const p = new Vector3().fromBufferAttribute(points, i).project(camera);
      expect(Math.abs(p.z)).toBeLessThan(1);
      extent = Math.max(extent, Math.abs(p.x) / .81, Math.abs(p.y) / .64);
    }
    expect(extent).toBeCloseTo(1);
    box.dispose();
  });

  it('reports a completely hidden build', () => {
    expect(() => photoCamera([], [10, 10, 10], 2 / 3)).toThrow(/Show some blocks/);
  });
});
