import { BoxGeometry, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { orbitCamera } from './orbitCamera.ts';
import { orbitFormats } from '../core/orbit.ts';

it.each(['technical', 'cinematic'] as const)('holds a steady %s framing over the full loop', style => {
  for (const [width, height] of Object.values(orbitFormats)) {
    for (const sizes of [[65, 2, 49], [4, 52, 7], [1, 1, 1], [32, 11, 2]]) {
      const layers = [new BoxGeometry(...sizes).translate(18, 14, -6), new BoxGeometry(1, 2, 2).translate(12, 19, 0)];
      const { place, bounds } = orbitCamera(layers, width / height, { style });
      const first = place(0).clone();
      const center = bounds.getCenter(new Vector3());
      let extent = 0, depth = 0;
      for (let i = 0; i < 180; i++) {
        const camera = place(i / 180);
        expect(camera.position.distanceTo(center)).toBeCloseTo(first.position.distanceTo(center));
        expect(camera.position.y).toBeCloseTo(first.position.y);
        for (const layer of layers) {
          const vertices = layer.getAttribute('position');
          for (let j = 0; j < vertices.count; j++) {
            const point = new Vector3().fromBufferAttribute(vertices, j).project(camera);
            extent = Math.max(extent, Math.abs(point.x), Math.abs(point.y));
            depth = Math.max(depth, Math.abs(point.z));
          }
        }
      }
      expect(extent).toBeCloseTo(.85, 3);
      expect(depth).toBeLessThan(1);
      expect(place(1).position.distanceTo(first.position)).toBeCloseTo(0);
      for (const layer of layers) layer.dispose();
    }
  }
});

it('uses a higher angle for a mechanism and rejects an empty scene', () => {
  const box = new BoxGeometry(20, 4, 12);
  const angle = (style: 'cinematic' | 'technical') =>
    -orbitCamera([box], 1, { style }).place(0).getWorldDirection(new Vector3()).y;
  expect(angle('technical')).toBeGreaterThan(angle('cinematic'));
  const { place, clearance } = orbitCamera([box], 1, { style: 'cinematic', background: 'scenic' });
  const scenic = place(.25);
  expect(-scenic.getWorldDirection(new Vector3()).y).toBeLessThan(angle('cinematic'));
  expect(clearance.height).toBe(Math.floor(scenic.position.y));
  expect(clearance.radius).toBe(Math.ceil(Math.hypot(scenic.position.x, scenic.position.z)));
  expect(scenic.far).toBeGreaterThan(clearance.radius + 100);
  expect(() => orbitCamera([], 1, { style: 'technical' })).toThrow(/visible/);
  box.dispose();
});

it('matches an adjusted preview to the exported tilt, zoom and opening angle', () => {
  const box = new BoxGeometry(53, 12, 15);
  const settings = { style: 'cinematic', background: 'scenic', tilt: 35 } as const;
  const preview = orbitCamera([box], 9 / 16, settings);
  const exported = orbitCamera([box], 9 / 16, { ...settings, zoom: 145, start: 0 });
  const corner = new Vector3(26.5, 6, 7.5);
  const normal = corner.clone().project(preview.place(-30 / 360));
  preview.setLens(145, 0);
  expect(exported.clearance).toEqual(preview.clearance);
  const first = exported.place(0).clone();
  expect(first.position.x).toBeCloseTo(0);
  expect(first.position.z).toBeGreaterThan(0);
  expect(first.getWorldDirection(new Vector3()).y).toBeCloseTo(-Math.sin(35 * Math.PI / 180));
  expect(corner.clone().project(first).x).toBeCloseTo(normal.x * 1.45);
  for (const turn of [0, .17, .5, .92, 1]) {
    const a = corner.clone().project(preview.place(turn));
    const b = corner.clone().project(exported.place(turn));
    expect(a.distanceTo(b)).toBeCloseTo(0);
  }
  expect(exported.place(1).position.distanceTo(first.position)).toBeCloseTo(0);
  box.dispose();
});

it('keeps portrait framing safe through the full turn until the user chooses a crop', () => {
  const box = new BoxGeometry(80, 9, 20);
  for (const tilt of [2, 35, 80]) {
    const orbit = orbitCamera([box], 9 / 16, { style: 'cinematic', background: 'scenic', tilt });
    function extent(zoom: number) {
      orbit.setLens(zoom);
      let max = 0;
      const vertices = box.getAttribute('position');
      for (let i = 0; i < 360; i++) {
        const cam = orbit.place(i / 360);
        for (let j = 0; j < vertices.count; j++) {
          const p = new Vector3().fromBufferAttribute(vertices, j).project(cam);
          max = Math.max(max, Math.abs(p.x), Math.abs(p.y));
        }
      }
      return max;
    }
    expect(extent(112)).toBeCloseTo(.952, 3);
    expect(extent(117)).toBeLessThan(1);
    expect(extent(118)).toBeGreaterThan(1);
  }
  box.dispose();
});
