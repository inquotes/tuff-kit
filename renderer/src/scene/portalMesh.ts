/**
 * End portal and end gateway surfaces on screen: the mesher's portal quads drawn with a
 * starfield material that reproduces the look of the game's `rendertype_end_portal` effect.
 *
 * The effect is a screen-space projection: every fragment looks up `environment/end_sky.png` at
 * its screen position, then adds 15 (portal) or 16 (gateway) layers of
 * `entity/end_portal/end_portal.png`, each sampled through its own scale, rotation and offset of
 * the screen position and multiplied by a colour from the game's shader, which is read from the
 * jar at load time. It does not animate (time is 0).
 */

import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  FrontSide,
  Group,
  Mesh,
  NearestFilter,
  NoColorSpace,
  RepeatWrapping,
  RGBAFormat,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  Vector3,
  Vector4,
  type Sphere,
} from 'three';
import { decodePng, type RgbaImage } from '../core/atlas/index.ts';
import type { PortalBuffers } from '../core/fluids/portal.ts';
import type { AssetSource } from '../core/types.ts';

const MAX_LAYERS = 16;
const SKY_PATH = 'assets/minecraft/textures/environment/end_sky.png';
const STARS_PATH = 'assets/minecraft/textures/entity/end_portal/end_portal.png';
const SHADER_PATH = 'assets/minecraft/shaders/core/rendertype_end_portal.fsh';

/** What the effect is drawn from, read from the asset stack. */
export interface PortalLook {
  readonly sky: RgbaImage;
  readonly stars: RgbaImage;
  /** One RGB colour per layer (layer 0 also tints the sky). */
  readonly colors: readonly (readonly [number, number, number])[];
}

/** Reads the two textures and the layer colours; missing pieces fall back to plain stand-ins. */
export function readPortalLook(assets: AssetSource): PortalLook {
  const image = (path: string): RgbaImage => {
    const bytes = assets.read(path);
    if (bytes !== undefined) {
      try {
        return decodePng(bytes);
      } catch {
        // fall through to the stand-in
      }
    }
    return { width: 1, height: 1, pixels: new Uint8Array([255, 255, 255, 255]) };
  };
  return { sky: image(SKY_PATH), stars: image(STARS_PATH), colors: layerColors(assets.read(SHADER_PATH)) };
}

/**
 * The `COLORS` table of the game's end portal fragment shader: the `vec3(r, g, b)` entries of the
 * array named `COLORS`. A dim teal-to-blue ramp when the shader can't be read.
 */
export function layerColors(shader: Uint8Array | undefined): [number, number, number][] {
  if (shader !== undefined) {
    const text = new TextDecoder().decode(shader);
    const table = /COLORS\s*=\s*vec3\s*\[\s*\]\s*\(([\s\S]*?)\)\s*;/.exec(text);
    if (table !== null) {
      const colors = [...table[1]!.matchAll(/vec3\(\s*([-\d.eE+]+)\s*,\s*([-\d.eE+]+)\s*,\s*([-\d.eE+]+)\s*\)/g)].map(
        (m) => [Number(m[1]), Number(m[2]), Number(m[3])] as [number, number, number],
      );
      if (colors.length >= MAX_LAYERS && colors.every((c) => c.every(Number.isFinite))) return colors.slice(0, MAX_LAYERS);
    }
  }
  return Array.from({ length: MAX_LAYERS }, (_, i) => {
    const t = i / (MAX_LAYERS - 1);
    return [0.02 + 0.06 * t, 0.1 + 0.2 * t, 0.1 + 0.5 * t] as [number, number, number];
  });
}

/**
 * Layer `n` (1-based) maps the screen position s (0–1 over the viewport) to star texture
 * coordinates: scale by (4.5 − n / 4) × 2, turn by (n² × 4321 + n × 9) × 2 degrees, shift x by
 * 17 / n, then halve and move by a quarter: uv = M · s + offset.
 */
export function layerTransform(n: number): { matrix: [number, number, number, number]; offset: [number, number] } {
  const scale = (4.5 - n / 4) * 2;
  const degrees = ((n * n * 4321 + n * 9) * 2) % 360;
  const angle = (degrees * Math.PI) / 180;
  const c = Math.cos(angle) * scale * 0.5;
  const s = Math.sin(angle) * scale * 0.5;
  return { matrix: [c, -s, s, c], offset: [(17 / n) * 0.5 + 0.25, 0.25] };
}

const VERTEX = /* glsl */ `
attribute float portalLayers;
varying vec4 vClip;
varying float vLayers;
void main() {
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  vClip = gl_Position;
  vLayers = portalLayers;
}
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D sky;
uniform sampler2D stars;
uniform vec4 layerMatrix[${MAX_LAYERS}];
uniform vec2 layerOffset[${MAX_LAYERS}];
uniform vec3 layerColor[${MAX_LAYERS}];
varying vec4 vClip;
varying float vLayers;

void main() {
  vec2 screen = vClip.xy / vClip.w * 0.5 + 0.5;
  vec3 color = texture2D(sky, screen).rgb * layerColor[0];
  for (int i = 0; i < ${MAX_LAYERS}; i++) {
    if (float(i) > vLayers - 0.5) break;
    vec4 m = layerMatrix[i];
    vec2 uv = vec2(dot(m.xy, screen), dot(m.zw, screen)) + layerOffset[i];
    color += texture2D(stars, uv).rgb * layerColor[i];
  }
  gl_FragColor = vec4(color, 1.0);
}
`;

function toTexture(image: RgbaImage, name: string): DataTexture {
  const texture = new DataTexture(image.pixels, image.width, image.height, RGBAFormat, UnsignedByteType);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.magFilter = NearestFilter;
  texture.minFilter = NearestFilter;
  texture.generateMipmaps = false;
  texture.flipY = false;
  // The game adds raw texel values; keep them as stored.
  texture.colorSpace = NoColorSpace;
  texture.name = name;
  texture.needsUpdate = true;
  return texture;
}

/** The starfield material; owns its two textures (freed by `disposePortalMaterial`). */
export function createPortalMaterial(look: PortalLook): ShaderMaterial {
  const transforms = Array.from({ length: MAX_LAYERS }, (_, i) => layerTransform(i + 1));
  return new ShaderMaterial({
    name: 'end portal',
    uniforms: {
      sky: { value: toTexture(look.sky, 'end sky') },
      stars: { value: toTexture(look.stars, 'end portal') },
      layerMatrix: { value: transforms.map((t) => new Vector4(...t.matrix)) },
      layerOffset: { value: transforms.map((t) => new Vector2(...t.offset)) },
      layerColor: { value: look.colors.map((c) => new Vector3(...c)) },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    side: FrontSide,
    toneMapped: false,
  });
}

function disposePortalMaterial(material: ShaderMaterial): void {
  (material.uniforms['sky']!.value as DataTexture).dispose();
  (material.uniforms['stars']!.value as DataTexture).dispose();
  material.dispose();
}

/** The portal quads of one volume. Empty (no mesh) when there are none. */
export class PortalMeshObject extends Group {
  private readonly material: ShaderMaterial;
  private mesh: Mesh | undefined;

  constructor(look: PortalLook, buffers: PortalBuffers | undefined, bounds: Sphere) {
    super();
    this.name = 'portal surfaces';
    this.material = createPortalMaterial(look);
    this.setBuffers(buffers, bounds);
  }

  setBuffers(buffers: PortalBuffers | undefined, bounds: Sphere): void {
    if (this.mesh !== undefined) {
      this.mesh.geometry.dispose();
      this.remove(this.mesh);
      this.mesh = undefined;
    }
    if (buffers === undefined || buffers.quadCount === 0) return;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(buffers.positions, 3));
    geometry.setAttribute('portalLayers', new BufferAttribute(buffers.layers, 1, false));
    geometry.setIndex(new BufferAttribute(buffers.indices, 1));
    geometry.boundingSphere = bounds.clone();
    this.mesh = new Mesh(geometry, this.material);
    this.mesh.name = 'portal surfaces';
    this.add(this.mesh);
  }

  get quadCount(): number {
    return (this.mesh?.geometry.index?.count ?? 0) / 6;
  }

  override dispose(): void {
    this.mesh?.geometry.dispose();
    this.mesh = undefined;
    disposePortalMaterial(this.material);
    this.clear();
    super.dispose();
  }
}
