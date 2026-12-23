import { Box3, PerspectiveCamera, Vector3, type BufferGeometry } from 'three';
import { orbitFit, type Orbit, type OrbitFraming } from '../core/orbit.ts';

/** Solve the four frustum inequalities over a full turn once, including overhangs
 * and entity geometry. Refitting each frame would visibly pump the zoom. */
export function orbitCamera(geometries: readonly BufferGeometry[], aspect: number,
  orbit: Pick<Orbit, 'style' | 'background'> & OrbitFraming) {
  const { style } = orbit;
  const scenic = orbit.background === 'scenic';
  const bounds = new Box3();
  for (const geometry of geometries) {
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    bounds.union(geometry.boundingBox!);
  }
  if (bounds.isEmpty()) throw Error('No visible blocks to orbit.');
  const center = bounds.getCenter(new Vector3());
  const size = bounds.getSize(new Vector3());
  const broad = Math.max(size.x, size.z) / Math.max(.1, size.y);
  const exterior = scenic ? Math.min(26, 7 + 3 * broad) : Math.min(29, 12 + 4 * broad);
  const tilt = orbit.tilt ?? (style === 'technical' ? 39 : exterior);
  const pitch = tilt * Math.PI / 180;
  const c = Math.cos(pitch), s = Math.sin(pitch);
  const camera = new PerspectiveCamera(style === 'technical' ? 25 : 34, aspect);
  // Hold the horizontal field of view of a square shot in portrait. Pulling
  // the eye back to compensate for a narrower frame can expose the terrain edge.
  if (scenic && aspect < 1)
    camera.fov = 360 / Math.PI * Math.atan(Math.tan(camera.fov * Math.PI / 360) / aspect);
  const vertical = Math.tan(camera.fov * Math.PI / 360) * orbitFit;
  const horizontal = vertical * aspect;
  // A vertex at radius r sweeps a circle. The maximum of a*cos + b*sin
  // is hypot(a,b), even when the extreme falls between two frames.
  const side = Math.hypot(c, 1 / horizontal);
  let distance = 0, top = -Infinity, bottom = -Infinity;
  for (const geometry of geometries) {
    const p = geometry.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const r = Math.hypot(p.getX(i) - center.x, p.getZ(i) - center.z);
      const y = p.getY(i) - center.y;
      distance = Math.max(distance, r * side + y * s);
      top = Math.max(top, r * Math.abs(c - s / vertical) + y * (s + c / vertical));
      bottom = Math.max(bottom, r * (c + s / vertical) + y * (s - c / vertical));
    }
  }
  const verticalDistance = (top + bottom) / 2;
  distance = Math.max(distance, verticalDistance, 1);
  // The close-up vertical fit corrects for perspective. On wide Builds the
  // horizontal fit moves the camera farther back, reducing that correction.
  const shift = (top - bottom) * vertical / 2 * (aspect < 1 ? verticalDistance / distance : 1);
  camera.near = distance / 100;
  camera.far = distance + size.length() + (scenic ? 512 : 1);
  // Zoom the lens after fitting. The path and landscape stay fixed, even when
  // cropping a long Build closely enough that moving the eye would enter it.
  let startTurn: number;
  function setLens(zoom = 100, start = 30) {
    startTurn = start / 360;
    camera.zoom = zoom / 100;
    camera.updateProjectionMatrix();
  }
  setLens(orbit.zoom, orbit.start);
  const target = new Vector3();
  function place(turn: number) {
    const angle = (turn + startTurn) * 2 * Math.PI;
    const x = Math.sin(angle), z = Math.cos(angle);
    target.set(-s * x, c, -s * z).multiplyScalar(shift).add(center);
    camera.position.set(c * x, s, c * z).multiplyScalar(distance).add(target);
    camera.lookAt(target);
    camera.updateMatrixWorld();
    return camera;
  }
  const clearance = {
    radius: Math.ceil(c * distance - s * shift),
    height: Math.floor(center.y + s * distance + c * shift),
  };
  return { place, bounds, clearance, tilt, setLens };
}
