/**
 * The 3D viewport: shows one piece of content on a canvas, frames it with Views,
 * supports orbit and free flight, and captures Renders at an exact size.
 *
 * Knows nothing about the app's UI or Electron; everything is drivable from code so
 * a hidden window can produce Renders on its own. Renders on demand only.
 */

import {
  Box3,
  Group,
  OrthographicCamera,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Sphere,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Object3D,
  type Texture,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { flyCamera, type FlightMotion } from './flight.ts';
import {
  containProjection,
  frameView,
  orthographicStandoff,
  orthographicToPerspective,
  perspectiveToOrthographic,
  viewOfPlacement,
  type CameraPlacement,
  type Sphere as PlainSphere,
} from './framing.ts';
import { encodeReadback } from './png.ts';
import { renderPhotograph, type PhotoScene } from './photograph.ts';
import { createSkyTexture } from './sky.ts';
import { DEFAULT_PERSPECTIVE, type ProjectionKind, type View, type ViewFraming } from './view.ts';

export interface CaptureOptions {
  /** A separate outdoor scene with its own portrait camera. */
  readonly photograph?: PhotoScene;
  /** Exact size of the Render in pixels, whatever the canvas size. */
  readonly width: number;
  readonly height: number;
  /** Leave the sky out and keep the background transparent. */
  readonly transparent?: boolean;
  /**
   * Frame this View for the Render's own aspect. Without one, the Render uses the
   * current camera, its field of view widened along whichever side the Render's shape
   * is longer than the canvas's, so everything visible on screen is in the Render.
   */
  readonly view?: View;
  /** Include overlays (selection outline, markers). Off by default: Renders show the build only. */
  readonly overlays?: boolean;
}

/** A ray in world coordinates (one unit per block). */
export interface WorldRay {
  readonly origin: [number, number, number];
  readonly direction: [number, number, number];
}

/** Cost of drawing frames, from `timeFrames`. */
export interface FrameTimings {
  readonly frames: number;
  readonly meanMs: number;
  readonly medianMs: number;
  readonly p95Ms: number;
  readonly maxMs: number;
  /** The same loop with nothing in the scene: the fixed cost of a draw plus the GPU sync. */
  readonly emptyMeanMs: number;
}

type AnyCamera = PerspectiveCamera | OrthographicCamera;

/** Framed when nothing is loaded, so the empty sky still has a sensible camera. */
const EMPTY_SPHERE: PlainSphere = { center: [0, 0, 0], radius: 8 };
/** Vertical degrees. Orbit Views are framed for seeing the build from a distance. */
const FLIGHT_FOV = 70;

export class Viewer {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly contentRoot = new Group();
  private readonly overlayRoot = new Group();
  private readonly overlays = new Map<string, Object3D>();
  private readonly changeListeners = new Set<() => void>();
  private readonly sky: Texture;
  private readonly perspective = new PerspectiveCamera();
  private orbitFov = this.perspective.fov;
  private readonly orthographic = new OrthographicCamera();
  /** Orthographic half-height at zoom 1; the controls zoom by changing `camera.zoom`. */
  private orthoHalfHeight = 10;
  private camera: AnyCamera = this.perspective;
  private readonly controls: OrbitControls;
  private flight: { motion: FlightMotion; lastTime: number } | undefined;
  private sphere: PlainSphere = EMPTY_SPHERE;
  private content: Object3D | undefined;
  private frameRequest: number | undefined;
  private readonly resizeObserver: ResizeObserver;
  private readonly cssSize = { width: 1, height: 1 };
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.sky = createSkyTexture();
    this.scene.background = this.sky;
    this.scene.add(this.contentRoot);
    this.scene.add(this.overlayRoot);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.addEventListener('change', () => {
      this.requestRender();
      for (const listener of this.changeListeners) listener();
    });

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.watchPixelRatio();
    this.resize();
    this.placeCamera(frameView(fallbackView(), this.sphere, this.aspect));
  }

  get hasContent(): boolean {
    return this.content !== undefined;
  }

  get projection(): ProjectionKind {
    return this.camera === this.perspective ? 'perspective' : 'orthographic';
  }

  /**
   * Shows `object` in place of whatever was shown. `bounds` is the box the content
   * occupies, in the object's world coordinates; Views frame it. The camera stays
   * where it is: call `applyView` to frame the new content.
   * The caller keeps ownership of the previous object (dispose it if it's done).
   */
  setContent(object: Object3D, bounds: Box3): void {
    this.contentRoot.clear();
    this.contentRoot.add(object);
    this.content = object;
    const sphere = bounds.isEmpty() ? new Sphere(new Vector3(), 0) : bounds.getBoundingSphere(new Sphere());
    this.sphere = { center: sphere.center.toArray(), radius: sphere.radius };
    this.controls.maxDistance = Math.max(sphere.radius, 8) * 20;
    this.requestRender();
  }

  clear(): void {
    this.contentRoot.clear();
    this.content = undefined;
    this.sphere = EMPTY_SPHERE;
    this.requestRender();
  }

  /**
   * Frames the loaded content (or an empty scene) as `view` says, including its
   * projection. On screen the canvas's own shape is used; `view.aspect` applies to Renders.
   */
  applyView(view: View): void {
    this.placeCamera(frameView(view, this.sphere, this.aspect));
    this.requestRender();
  }

  /** Switches projection, keeping what is seen at the orbit target the same size. */
  setProjection(kind: ProjectionKind): void {
    if (kind === this.projection) return;
    const target = this.controls.target.clone();
    const direction = target.clone().sub(this.camera.position).normalize();
    const fov = this.perspective.fov;
    let placement: CameraPlacement;
    if (kind === 'orthographic') {
      const halfHeight = perspectiveToOrthographic(this.camera.position.distanceTo(target), fov);
      const standoff = orthographicStandoff(this.sphere.radius) + target.distanceTo(new Vector3(...this.sphere.center));
      placement = {
        position: target.clone().addScaledVector(direction, -standoff).toArray(),
        target: target.toArray(),
        projection: { kind: 'orthographic', halfHeight },
      };
    } else {
      const distance = orthographicToPerspective(this.orthoHalfHeight / this.orthographic.zoom, fov);
      placement = {
        position: target.clone().addScaledVector(direction, -distance).toArray(),
        target: target.toArray(),
        projection: { kind: 'perspective', fov },
      };
    }
    this.placeCamera(placement);
    this.requestRender();
  }

  get flying(): boolean {
    return !this.controls.enabled;
  }

  /** Switch lenses in place, preserving the orbit View's own FOV for the return trip. */
  setFlying(enabled: boolean): void {
    if (enabled === this.flying) return;
    if (enabled) this.orbitFov = this.perspective.fov;
    this.controls.enabled = !enabled;
    this.flight = undefined;
    this.perspective.fov = enabled ? FLIGHT_FOV : this.orbitFov;
    this.perspective.updateProjectionMatrix();
    this.requestRender();
  }

  lookAround(yaw: number, pitch: number): void {
    if (!this.flying) return;
    flyCamera(this.camera.position, this.controls.target, this.sphere.center, this.controls.maxDistance, { yaw, pitch });
    this.controls.update();
  }

  setFlightMotion(motion: FlightMotion): void {
    if (!this.flying) return;
    if (!motion.forward && !motion.right && !motion.up) {
      this.flight = undefined;
      return;
    }
    this.flight = { motion, lastTime: this.flight?.lastTime ?? performance.now() };
    this.requestRender();
  }

  /** Called whenever the user moves the camera. Returns a function that stops listening. */
  onCameraChange(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  /** The bounding sphere Views frame (the content's, or a small default when empty). */
  get bounds(): PlainSphere {
    return this.sphere;
  }

  /** Where the camera is now, as plain numbers. */
  currentPlacement(): CameraPlacement {
    const target = this.controls.target.toArray();
    const position = this.camera.position.toArray();
    if (this.camera === this.perspective) return { position, target, projection: { kind: 'perspective', fov: this.perspective.fov } };
    return { position, target, projection: { kind: 'orthographic', halfHeight: this.orthoHalfHeight / this.orthographic.zoom } };
  }

  /**
   * The current camera as a View relative to the content: direction, projection, and the
   * zoom and pan as proportions of the content's bounding sphere, for the canvas's shape.
   */
  currentView(name: string, framing: ViewFraming = { kind: 'fit-sphere', margin: 0.04 }): View {
    return viewOfPlacement(this.currentPlacement(), this.sphere, this.aspect, { name, framing, aspect: null });
  }

  /** The ray under a point of the canvas, in client (CSS pixel) coordinates. */
  rayAt(clientX: number, clientY: number): WorldRay {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.camera.updateMatrixWorld();
    const raycaster = new Raycaster();
    raycaster.setFromCamera(ndc, this.camera);
    return { origin: raycaster.ray.origin.toArray(), direction: raycaster.ray.direction.toArray() };
  }

  /** Where a world point appears on the canvas, in client coordinates (for scripted clicks). */
  clientPointOf(point: readonly [number, number, number]): [number, number] {
    const rect = this.canvas.getBoundingClientRect();
    this.camera.updateMatrixWorld();
    const v = new Vector3(...point).project(this.camera);
    return [rect.left + ((v.x + 1) / 2) * rect.width, rect.top + ((1 - v.y) / 2) * rect.height];
  }

  /**
   * Shows `object` on top of the content under `key`, replacing what was there; undefined
   * removes it. The caller keeps ownership (dispose what it replaces).
   */
  setOverlay(key: string, object: Object3D | undefined): void {
    const previous = this.overlays.get(key);
    if (previous !== undefined) this.overlayRoot.remove(previous);
    if (object === undefined) this.overlays.delete(key);
    else {
      this.overlays.set(key, object);
      this.overlayRoot.add(object);
    }
    this.requestRender();
  }

  /**
   * Measures what a frame costs: draws `frames` frames from a camera circling the content
   * (so the translucent layer re-sorts each time), waiting for the GPU after each one, and
   * returns milliseconds per frame. Restores the camera afterwards.
   */
  timeFrames(frames = 300): FrameTimings {
    const gl = this.renderer.getContext();
    const pixel = new Uint8Array(4);
    const saved = this.currentPlacement();
    const target = this.controls.target.clone();
    const offset = this.camera.position.clone().sub(target);
    const radius = Math.hypot(offset.x, offset.z);
    const run = (count: number): number[] => {
      const times: number[] = [];
      for (let i = 0; i < count; i++) {
        const angle = (i / count) * Math.PI * 2;
        this.camera.position.set(target.x + Math.sin(angle) * radius, target.y + offset.y, target.z + Math.cos(angle) * radius);
        this.camera.lookAt(target);
        const start = performance.now();
        this.renderNow();
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        times.push(performance.now() - start);
      }
      return times;
    };
    run(10);
    const times = run(frames);
    const removed = [...this.contentRoot.children];
    this.contentRoot.clear();
    const empty = run(Math.min(frames, 60));
    for (const child of removed) this.contentRoot.add(child);
    this.placeCamera(saved);
    this.renderNow();
    const sorted = [...times].sort((a, b) => a - b);
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    return {
      frames,
      meanMs: mean(times),
      medianMs: sorted[Math.floor(sorted.length / 2)]!,
      p95Ms: sorted[Math.floor(sorted.length * 0.95)]!,
      maxMs: sorted[sorted.length - 1]!,
      emptyMeanMs: mean(empty),
    };
  }

  /** Renders a PNG at exactly `width` × `height` pixels. */
  async capture(options: CaptureOptions): Promise<Uint8Array> {
    const { width, height, transparent = false, view, overlays = false } = options;
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
      throw new Error(`Render size must be whole pixels, got ${width}x${height}`);
    }
    const aspect = width / height;
    const camera = view === undefined ? this.cameraForAspect(aspect) : buildCamera(frameView(view, this.sphere, aspect), aspect);
    this.fitDepthRange(camera);

    const gl = this.renderer.getContext();
    const savedPixelRatio = this.renderer.getPixelRatio();
    const savedBackground = this.scene.background;
    let pixels: Uint8Array;
    try {
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(width, height, false);
      if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) {
        throw new Error(
          `Render size ${width}x${height} is larger than this GPU allows (got ${gl.drawingBufferWidth}x${gl.drawingBufferHeight})`,
        );
      }
      if (transparent) this.scene.background = null;
      this.overlayRoot.visible = overlays;
      this.renderer.setClearColor(0x000000, 0);
      if (options.photograph) renderPhotograph(this.renderer, options.photograph, aspect);
      else this.renderer.render(this.scene, camera);
      // Read in the same task as the draw: the drawing buffer isn't preserved after it.
      pixels = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    } finally {
      this.scene.background = savedBackground;
      this.overlayRoot.visible = true;
      this.renderer.setPixelRatio(savedPixelRatio);
      this.renderer.setSize(this.cssSize.width, this.cssSize.height, false);
      this.renderNow();
    }
    return encodeReadback(pixels, width, height, transparent);
  }

  /**
   * Schedules one frame; repeated calls before it runs coalesce. While the canvas is hidden
   * (another area is showing) nothing is drawn: showing it again resizes, which draws.
   */
  requestRender(): void {
    if (this.frameRequest !== undefined) return;
    this.frameRequest = requestAnimationFrame((now) => {
      if (this.hidden) {
        this.frameRequest = undefined;
        return;
      }
      if (this.flight !== undefined) {
        // Limit the step after a stalled frame, e.g. while loading a large Schematic.
        const seconds = Math.max(0, Math.min(0.1, (now - this.flight.lastTime) / 1000));
        this.flight.lastTime = now;
        flyCamera(this.camera.position, this.controls.target, this.sphere.center, this.controls.maxDistance, { motion: this.flight.motion, seconds });
        this.controls.update();
      }
      this.frameRequest = undefined;
      this.renderNow();
      if (this.flight !== undefined) this.requestRender();
    });
  }

  /** The canvas takes no space (it, or an ancestor, is `display: none`). */
  get hidden(): boolean {
    return this.canvas.clientWidth === 0 || this.canvas.clientHeight === 0;
  }

  renderNow(): void {
    this.fitDepthRange(this.camera);
    this.renderer.render(this.scene, this.camera);
  }

  /** Re-reads the canvas's CSS size and the device pixel ratio. Called automatically on resize. */
  resize(): void {
    // Hidden: keep the last size (and camera aspect) until it is shown again; the ResizeObserver
    // calls this again then, as the size goes from nothing back to something.
    if (this.hidden) return;
    const width = Math.max(1, this.canvas.clientWidth);
    const height = Math.max(1, this.canvas.clientHeight);
    this.cssSize.width = width;
    this.cssSize.height = height;
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.setSize(width, height, false);
    this.updateProjection(this.camera, this.aspect);
    this.renderNow();
  }

  dispose(): void {
    this.disposed = true;
    if (this.frameRequest !== undefined) cancelAnimationFrame(this.frameRequest);
    this.resizeObserver.disconnect();
    this.controls.dispose();
    this.sky.dispose();
    this.renderer.dispose();
  }

  /** ResizeObserver misses a pixel-ratio change alone (moving to another monitor, zooming). */
  private watchPixelRatio(): void {
    const query = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    query.addEventListener(
      'change',
      () => {
        if (this.disposed) return;
        this.resize();
        this.watchPixelRatio();
      },
      { once: true },
    );
  }

  private get aspect(): number {
    return this.cssSize.width / this.cssSize.height;
  }

  private placeCamera(placement: CameraPlacement): void {
    const { projection } = placement;
    if (projection.kind === 'perspective') {
      this.perspective.fov = projection.fov;
      this.camera = this.perspective;
    } else {
      this.orthoHalfHeight = projection.halfHeight;
      this.orthographic.zoom = 1;
      this.camera = this.orthographic;
    }
    this.camera.position.set(...placement.position);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(...placement.target);
    this.updateProjection(this.camera, this.aspect);
    this.controls.object = this.camera;
    this.controls.target.set(...placement.target);
    this.controls.update();
  }

  private updateProjection(camera: AnyCamera, aspect: number): void {
    if (camera instanceof PerspectiveCamera) {
      camera.aspect = aspect;
    } else {
      const halfHeight = camera === this.orthographic ? this.orthoHalfHeight : camera.top;
      camera.top = halfHeight;
      camera.bottom = -halfHeight;
      camera.left = -halfHeight * aspect;
      camera.right = halfHeight * aspect;
    }
    camera.updateProjectionMatrix();
  }

  /** A copy of the current camera for another aspect, widened so it shows all the canvas shows. */
  private cameraForAspect(aspect: number): AnyCamera {
    const camera = this.camera.clone();
    if (camera instanceof OrthographicCamera) {
      const placed = containProjection({ kind: 'orthographic', halfHeight: this.orthoHalfHeight }, this.aspect, aspect);
      camera.top = placed.kind === 'orthographic' ? placed.halfHeight : this.orthoHalfHeight;
    } else {
      const placed = containProjection({ kind: 'perspective', fov: camera.fov }, this.aspect, aspect);
      if (placed.kind === 'perspective') camera.fov = placed.fov;
    }
    this.updateProjection(camera, aspect);
    return camera;
  }

  /** Tightens near/far around the content for depth precision, wherever the camera is. */
  private fitDepthRange(camera: AnyCamera): void {
    // Clipping planes measure depth along the gaze, even when looking past the build.
    const distance = new Vector3(...this.sphere.center).sub(camera.position).dot(camera.getWorldDirection(new Vector3()));
    const reach = this.sphere.radius + 1;
    if (camera instanceof PerspectiveCamera) {
      camera.near = Math.max(0.05, distance - reach);
      camera.far = Math.max(camera.near + 1, distance + reach);
    } else {
      // An orthographic near plane may sit behind the camera.
      camera.near = distance - reach;
      camera.far = distance + reach;
    }
    camera.updateProjectionMatrix();
  }
}

function fallbackView(): View {
  return { name: 'initial', yaw: 135, pitch: 30, projection: DEFAULT_PERSPECTIVE, framing: { kind: 'fit-sphere', margin: 0.04 }, aspect: null };
}

function buildCamera(placement: CameraPlacement, aspect: number): AnyCamera {
  const { projection } = placement;
  let camera: AnyCamera;
  if (projection.kind === 'perspective') {
    camera = new PerspectiveCamera(projection.fov, aspect);
  } else {
    const h = projection.halfHeight;
    camera = new OrthographicCamera(-h * aspect, h * aspect, h, -h);
  }
  camera.position.set(...placement.position);
  camera.lookAt(...placement.target);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  return camera;
}
