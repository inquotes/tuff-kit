import { describe, expect, it } from 'vitest';
import { containProjection, frameView, viewOfPlacement, type CameraPlacement, type Sphere, type Vec3 } from './framing.ts';
import { checkViewName, findViewByName, parseViewFile, serializeView, viewFileName } from './viewFile.ts';
import { DEFAULT_PERSPECTIVE, ORTHOGRAPHIC, presetView, type View } from './view.ts';

const FRAMING = { kind: 'fit-sphere', margin: 0.04 } as const;
const REST = { name: 'saved', framing: FRAMING, aspect: null };

const close = (actual: Vec3, expected: Vec3, digits = 6): void => {
  actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, digits));
};

/** A placement expressed relative to a sphere: what should stay the same when the build grows. */
function relative(p: CameraPlacement, s: Sphere): { position: Vec3; target: Vec3; extent: number } {
  const rel = (v: Vec3): Vec3 => [(v[0] - s.center[0]) / s.radius, (v[1] - s.center[1]) / s.radius, (v[2] - s.center[2]) / s.radius];
  const extent = p.projection.kind === 'orthographic' ? p.projection.halfHeight / s.radius : 0;
  return { position: rel(p.position), target: rel(p.target), extent };
}

describe('camera → View → camera', () => {
  const small: Sphere = { center: [4, 3, 5], radius: 6 };
  const big: Sphere = { center: [-100, 40, 250], radius: 90 };
  const aspect = 1.6;

  // A camera the user has orbited, zoomed and panned.
  const perspective: CameraPlacement = { position: [20, 15, 24], target: [5, 2.5, 6], projection: { kind: 'perspective', fov: 40 } };
  const orthographic: CameraPlacement = { position: [-10, 20, 30], target: [3, 4, 4], projection: { kind: 'orthographic', halfHeight: 3.5 } };

  it.each([
    ['perspective', perspective],
    ['orthographic', orthographic],
  ] as const)('reproduces a %s camera exactly on the same build', (_kind, placement) => {
    const view = viewOfPlacement(placement, small, aspect, REST);
    const again = frameView(view, small, aspect);
    close(again.target, placement.target);
    if (placement.projection.kind === 'perspective') {
      close(again.position, placement.position);
      expect(again.projection).toEqual(placement.projection);
    } else {
      expect(again.projection.kind).toBe('orthographic');
      if (again.projection.kind === 'orthographic') expect(again.projection.halfHeight).toBeCloseTo(placement.projection.halfHeight, 6);
      // Orthographic: same line of sight (the distance along it doesn't change the picture).
      const d0 = norm(sub(placement.target, placement.position));
      const d1 = norm(sub(again.target, again.position));
      close(d1, d0);
    }
  });

  it('frames a bigger build the same way (everything scales with the bounding sphere)', () => {
    const view = viewOfPlacement(perspective, small, aspect, REST);
    const onSmall = relative(frameView(view, small, aspect), small);
    const onBig = relative(frameView(view, big, aspect), big);
    close(onBig.position, onSmall.position);
    close(onBig.target, onSmall.target);

    const orthoView = viewOfPlacement(orthographic, small, aspect, REST);
    expect(relative(frameView(orthoView, big, aspect), big).extent).toBeCloseTo(relative(frameView(orthoView, small, aspect), small).extent, 6);
  });

  it('survives the trip through a View file', () => {
    const view = viewOfPlacement(perspective, small, aspect, REST);
    const parsed = parseViewFile(serializeView(view), 'saved.json');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const again = frameView(parsed.view, big, aspect);
    const expected = frameView(view, big, aspect);
    close(again.position, expected.position, 0);
    close(again.target, expected.target, 1);
  });

  it('gives zoom 1 and no target offset for an untouched built-in View', () => {
    const preset = presetView('iso-se');
    const view = viewOfPlacement(frameView(preset, small, aspect), small, aspect, REST);
    expect(view.zoom).toBeCloseTo(1, 9);
    close(view.target!, [0, 0, 0]);
    expect(view.yaw).toBeCloseTo(preset.yaw, 6);
    expect(view.pitch).toBeCloseTo(preset.pitch, 6);
  });

  it('zoom 2 halves the distance; a target offset moves the target by radii', () => {
    const base = presetView('front');
    const p1 = frameView(base, small, aspect);
    const p2 = frameView({ ...base, zoom: 2, target: [0.5, 0, 0] }, small, aspect);
    const dist = (p: CameraPlacement) => Math.hypot(...sub(p.target, p.position));
    expect(dist(p2)).toBeCloseTo(dist(p1) / 2, 6);
    close(p2.target, [small.center[0] + 3, small.center[1], small.center[2]]);
  });
});

describe('containProjection', () => {
  it('keeps the projection when the Render is wider than the screen', () => {
    expect(containProjection({ kind: 'perspective', fov: 40 }, 1.5, 2)).toEqual({ kind: 'perspective', fov: 40 });
    expect(containProjection({ kind: 'orthographic', halfHeight: 10 }, 1.5, 1.5)).toEqual({ kind: 'orthographic', halfHeight: 10 });
  });

  it('widens the vertical extent for a narrower Render so the horizontal extent is kept', () => {
    // Window 1.6, Render 2:3: the Render must show at least the window's width.
    const ortho = containProjection({ kind: 'orthographic', halfHeight: 10 }, 1.6, 2 / 3);
    expect(ortho.kind === 'orthographic' && ortho.halfHeight).toBeCloseTo(24, 6);
    const wide = { kind: 'perspective', fov: 40 } as const;
    const tall = containProjection(wide, 1.6, 2 / 3);
    const halfWidth = (fov: number, a: number) => Math.tan((fov * Math.PI) / 360) * a;
    expect(tall.kind === 'perspective' && halfWidth(tall.fov, 2 / 3)).toBeCloseTo(halfWidth(40, 1.6), 9);
  });

  it('never crops: the Render contains the screen in both directions', () => {
    for (const [from, to] of [
      [1.6, 0.5],
      [1.6, 3],
      [0.7, 1],
      [1, 1],
    ] as const) {
      const p = containProjection({ kind: 'perspective', fov: 50 }, from, to);
      if (p.kind !== 'perspective') throw new Error();
      const t0 = Math.tan((50 * Math.PI) / 360);
      const t1 = Math.tan((p.fov * Math.PI) / 360);
      expect(t1).toBeGreaterThanOrEqual(t0 - 1e-12);
      expect(t1 * to).toBeGreaterThanOrEqual(t0 * from - 1e-12);
    }
  });
});

describe('View files', () => {
  it('names files after the View', () => {
    expect(viewFileName('Courtyard from the gate')).toBe('courtyard-from-the-gate.json');
    expect(viewFileName('  Été / Nord!! ')).toBe('ete-nord.json');
    expect(viewFileName('***')).toBeUndefined();
    expect(viewFileName('x'.repeat(100))).toBe(`${'x'.repeat(64)}.json`);
  });

  it('refuses empty names and built-in names', () => {
    expect(checkViewName('  ')).toMatch(/name/);
    expect(checkViewName('???')).toMatch(/letter or digit/);
    expect(checkViewName('Front')).toMatch(/built-in/);
    expect(checkViewName('iso-se-ortho')).toMatch(/built-in/);
    expect(checkViewName('Front porch')).toBeUndefined();
  });

  it('writes and reads back a View, leaving defaults out', () => {
    const view: View = { name: 'Gate', yaw: 12.3456, pitch: -5, projection: DEFAULT_PERSPECTIVE, framing: FRAMING, aspect: null, zoom: 1, target: [0, 0, 0] };
    const text = serializeView(view);
    expect(JSON.parse(text)).toEqual({
      format: 'tuff-kit-view',
      version: 1,
      name: 'Gate',
      yaw: 12.35,
      pitch: -5,
      projection: { kind: 'perspective', fov: 40 },
      framing: FRAMING,
      aspect: null,
    });
    const parsed = parseViewFile(text, 'gate.json');
    expect(parsed).toEqual({ ok: true, view: { name: 'Gate', yaw: 12.35, pitch: -5, projection: DEFAULT_PERSPECTIVE, framing: FRAMING, aspect: null } });
  });

  it('fills in defaults and takes the name from the file when missing', () => {
    const parsed = parseViewFile('{"yaw": 90, "pitch": 30, "projection": {"kind": "orthographic"}, "zoom": 2}', 'west-side.json');
    expect(parsed).toEqual({ ok: true, view: { name: 'west-side', yaw: 90, pitch: 30, projection: ORTHOGRAPHIC, framing: FRAMING, aspect: null, zoom: 2 } });
  });

  it.each([
    ['{"yaw": 0, "pitch": 0', /not valid JSON/],
    ['[1, 2]', /not a JSON object/],
    ['{"pitch": 0, "projection": {"kind": "orthographic"}}', /"yaw"/],
    ['{"yaw": 0, "pitch": 120, "projection": {"kind": "orthographic"}}', /"pitch"/],
    ['{"yaw": 0, "pitch": 0, "projection": {"kind": "fisheye"}}', /"projection"/],
    ['{"yaw": 0, "pitch": 0, "projection": {"kind": "perspective", "fov": 0}}', /fov/],
    ['{"yaw": 0, "pitch": 0, "projection": {"kind": "orthographic"}, "zoom": -1}', /"zoom"/],
    ['{"yaw": 0, "pitch": 0, "projection": {"kind": "orthographic"}, "target": [1, 2]}', /"target"/],
    ['{"format": "something-else", "yaw": 0, "pitch": 0, "projection": {"kind": "orthographic"}}', /"format"/],
  ])('reports a malformed file: %s', (text, problem) => {
    const parsed = parseViewFile(text, 'bad.json');
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.message).toMatch(/^bad\.json: /);
      expect(parsed.message).toMatch(problem);
    }
  });

  it('finds a View by name or file name, ignoring case', () => {
    const entries = [{ view: { ...presetView('front'), name: 'Front Porch' } }, { view: { ...presetView('back'), name: 'Garden' } }];
    expect(findViewByName(entries, 'front porch')?.view.name).toBe('Front Porch');
    expect(findViewByName(entries, 'front-porch')?.view.name).toBe('Front Porch');
    expect(findViewByName(entries, 'garden.json')?.view.name).toBe('Garden');
    expect(findViewByName(entries, 'cellar')).toBeUndefined();
  });
});

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function norm(v: Vec3): Vec3 {
  const l = Math.hypot(...v);
  return [v[0] / l, v[1] / l, v[2] / l];
}
