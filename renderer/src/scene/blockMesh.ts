/**
 * Block meshes on screen: the mesher's per-layer buffers as three meshes (solid, cutout,
 * translucent) sharing one atlas texture, drawn with a small shader that does what the game's
 * terrain shader does with colour, in sRGB-encoded values written to the screen as is:
 *
 *   vertex:   colour = vertex colour (shade × tint × AO) × light map(block, sky)
 *   fragment: texel × colour (interpolated across the triangle)
 *
 * The light map is a 16×16 texture of `lightmapTexel` (noon, default brightness), linearly
 * filtered and sampled at `level / 16 + 0.5 / 16` per vertex, exactly as 26.3's `terrain.vsh`
 * samples its light map with `sample_lightmap`; fractional levels from smooth lighting blend the
 * neighbouring texels. Keeping light as a vertex attribute leaves room for time of day: only the
 * texture would change.
 */

import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  FrontSide,
  Group,
  LinearFilter,
  Mesh,
  NoColorSpace,
  NormalBlending,
  OrthographicCamera,
  RGBAFormat,
  ShaderMaterial,
  Sphere,
  UnsignedByteType,
  Vector3,
  type Camera,
  type Texture,
} from 'three';
import { lightmapTexel, type LightmapOptions } from '../core/light/index.ts';
import type { LayerBuffers, MeshBuffers } from '../core/mesh/index.ts';

const VERTEX = /* glsl */ `
uniform sampler2D lightmap;
attribute vec4 tint;
// Sky and block light in 1/16 levels (0-240), as the game's packed light coordinates.
attribute vec2 light;
varying vec2 vUv;
varying vec4 vColor;
void main() {
  vUv = uv;
  // u = block light, v = sky light, as the game's sample_lightmap.
  vec2 at = clamp(light.yx / 256.0 + 0.5 / 16.0, vec2(0.5 / 16.0), vec2(15.5 / 16.0));
  vColor = tint * vec4(texture2D(lightmap, at).rgb, 1.0);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D atlas;
varying vec2 vUv;
varying vec4 vColor;

// The atlas is an sRGB texture, so sampling returns linear values; turn them back into the
// stored sRGB values (to the nearest byte) so the multiply below matches the game's.
vec3 encodeSrgb(vec3 c) {
  vec3 low = c * 12.92;
  vec3 high = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
  return floor(mix(low, high, step(vec3(0.0031308), c)) * 255.0 + 0.5) / 255.0;
}

void main() {
  vec4 texel = texture2D(atlas, vUv);
#ifdef CUTOUT
  if (texel.a < 0.5) discard;
#endif
  vec3 color = encodeSrgb(texel.rgb) * vColor.rgb;
#ifdef TRANSLUCENT
  gl_FragColor = vec4(color, texel.a * vColor.a);
#else
  gl_FragColor = vec4(color, 1.0);
#endif
}
`;

/**
 * The game's light map as a 16×16 RGBA8 texture (as the game stores it): x = block light,
 * y = sky light. Values are raw (no colour-space conversion), linearly filtered.
 */
export function createLightmapTexture(options: LightmapOptions = {}): DataTexture {
  const data = new Uint8Array(16 * 16 * 4);
  for (let sky = 0; sky < 16; sky++) {
    for (let block = 0; block < 16; block++) {
      const [r, g, b] = lightmapTexel(block, sky, options);
      const i = (sky * 16 + block) * 4;
      data[i] = Math.round(r * 255);
      data[i + 1] = Math.round(g * 255);
      data[i + 2] = Math.round(b * 255);
      data[i + 3] = 255;
    }
  }
  const texture = new DataTexture(data, 16, 16, RGBAFormat, UnsignedByteType);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.flipY = false;
  texture.colorSpace = NoColorSpace;
  texture.name = 'lightmap';
  texture.needsUpdate = true;
  return texture;
}

export type BlockLayerName = 'solid' | 'cutout' | 'translucent';
const LAYERS: readonly BlockLayerName[] = ['solid', 'cutout', 'translucent'];

/** One material per layer for a given atlas and light map texture. Owns neither. */
export function createBlockMaterials(atlas: Texture, lightmap: Texture): Record<BlockLayerName, ShaderMaterial> {
  const make = (layer: BlockLayerName): ShaderMaterial => {
    const material = new ShaderMaterial({
      name: `blocks (${layer})`,
      uniforms: { atlas: { value: atlas }, lightmap: { value: lightmap } },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      defines: layer === 'solid' ? { SOLID: '' } : layer === 'cutout' ? { CUTOUT: '' } : { TRANSLUCENT: '' },
      side: FrontSide,
      transparent: layer === 'translucent',
      // As the game's translucent terrain: blended, depth-tested and depth-written, sorted back to front.
      depthWrite: true,
      blending: NormalBlending,
      toneMapped: false,
    });
    return material;
  };
  return { solid: make('solid'), cutout: make('cutout'), translucent: make('translucent') };
}

/**
 * The meshes for one volume. `setBuffers` replaces the geometry (re-meshing); `dispose` frees
 * geometries, materials and the light map but not the atlas texture, which the caller owns.
 */
export class BlockMeshObject extends Group {
  private readonly materials: Record<BlockLayerName, ShaderMaterial>;
  private readonly lightmap: DataTexture;
  private readonly meshes: Mesh<BufferGeometry, ShaderMaterial>[] = [];

  /** Borrow the current layers for photography. This object owns their buffers. */
  get blockLayers(): readonly Mesh<BufferGeometry, ShaderMaterial>[] {
    return this.meshes;
  }

  constructor(atlas: Texture, buffers: MeshBuffers, bounds: Sphere) {
    super();
    this.name = 'blocks';
    this.lightmap = createLightmapTexture();
    this.materials = createBlockMaterials(atlas, this.lightmap);
    this.setBuffers(buffers, bounds);
  }

  setBuffers(buffers: MeshBuffers, bounds: Sphere): void {
    for (const mesh of this.meshes) {
      mesh.geometry.dispose();
      this.remove(mesh);
    }
    this.meshes.length = 0;
    LAYERS.forEach((layer, i) => {
      const data = buffers.layers[i]!;
      if (data.quadCount === 0) return;
      const geometry = toGeometry(data, bounds);
      const mesh = new Mesh(geometry, this.materials[layer]);
      mesh.name = `blocks ${layer}`;
      mesh.renderOrder = i;
      if (layer === 'translucent') {
        const sorter = new TranslucentSorter(data, geometry);
        mesh.onBeforeRender = (_renderer, _scene, camera) => sorter.sortFor(camera);
      }
      this.meshes.push(mesh);
      this.add(mesh);
    });
  }

  get quadCount(): number {
    return this.meshes.reduce((n, mesh) => n + (mesh.geometry.index?.count ?? 0) / 6, 0);
  }

  override dispose(): void {
    for (const mesh of this.meshes) mesh.geometry.dispose();
    for (const material of Object.values(this.materials)) material.dispose();
    this.lightmap.dispose();
    this.meshes.length = 0;
    this.clear();
    super.dispose();
  }
}

function toGeometry(data: LayerBuffers, bounds: Sphere): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(data.positions, 3));
  geometry.setAttribute('uv', new BufferAttribute(data.uvs, 2));
  geometry.setAttribute('tint', new BufferAttribute(data.colors, 4, true));
  geometry.setAttribute('light', new BufferAttribute(data.light, 2, false));
  geometry.setIndex(new BufferAttribute(data.indices, 1));
  geometry.boundingSphere = bounds.clone();
  return geometry;
}

/**
 * Keeps translucent quads drawn back to front: re-sorts the index buffer whenever the camera
 * has moved enough to matter. Sorting is by distance from the camera (perspective) or depth
 * along the view direction (orthographic), at quad centres, as the game sorts its translucent
 * terrain.
 */
class TranslucentSorter {
  private readonly centers: Float32Array;
  private readonly keys: Float64Array;
  private readonly depth: Float32Array;
  private readonly index: BufferAttribute;
  private readonly lastPosition = new Vector3(Infinity, Infinity, Infinity);
  private readonly lastDirection = new Vector3();
  private readonly position = new Vector3();
  private readonly direction = new Vector3();
  private readonly quadCount: number;

  constructor(data: LayerBuffers, geometry: BufferGeometry) {
    this.quadCount = data.quadCount;
    this.centers = new Float32Array(data.quadCount * 3);
    const p = data.positions;
    for (let q = 0; q < data.quadCount; q++) {
      for (let a = 0; a < 3; a++) {
        this.centers[q * 3 + a] = (p[q * 12 + a]! + p[q * 12 + 3 + a]! + p[q * 12 + 6 + a]! + p[q * 12 + 9 + a]!) / 4;
      }
    }
    this.keys = new Float64Array(data.quadCount);
    this.depth = new Float32Array(data.quadCount);
    this.index = geometry.index!;
  }

  sortFor(camera: Camera): void {
    // The meshes sit at the world origin with no transform; camera space = world space here.
    camera.getWorldPosition(this.position);
    camera.getWorldDirection(this.direction);
    const ortho = camera instanceof OrthographicCamera;
    const moved = ortho ? this.direction.angleTo(this.lastDirection) > 0.01 : this.position.distanceToSquared(this.lastPosition) > 0.25;
    if (!moved && this.lastDirection.lengthSq() > 0) return;
    this.lastPosition.copy(this.position);
    this.lastDirection.copy(this.direction);

    const { centers, depth, keys, quadCount: n } = this;
    const { x: cx, y: cy, z: cz } = this.position;
    const { x: dx, y: dy, z: dz } = this.direction;
    let min = Infinity;
    let max = -Infinity;
    for (let q = 0; q < n; q++) {
      const x = centers[q * 3]! - cx;
      const y = centers[q * 3 + 1]! - cy;
      const z = centers[q * 3 + 2]! - cz;
      const d = ortho ? x * dx + y * dy + z * dz : x * x + y * y + z * z;
      depth[q] = d;
      if (d < min) min = d;
      if (d > max) max = d;
    }
    const indices = this.index.array as Uint32Array;
    if (n < 1 << 21) {
      // Farthest first: key = quantised (max − depth) in the high bits, quad number in the low 21.
      const scale = max > min ? (2 ** 31 - 1) / (max - min) : 0;
      for (let q = 0; q < n; q++) keys[q] = Math.floor((max - depth[q]!) * scale) * 2 ** 21 + q;
      keys.sort();
      for (let i = 0; i < n; i++) writeQuad(indices, i, keys[i]! % 2 ** 21);
    } else {
      const order = Array.from({ length: n }, (_, q) => q).sort((a, b) => depth[b]! - depth[a]!);
      order.forEach((q, i) => writeQuad(indices, i, q));
    }
    this.index.needsUpdate = true;
  }
}

function writeQuad(indices: Uint32Array, slot: number, quad: number): void {
  const v = quad * 4;
  const i = slot * 6;
  indices[i] = v;
  indices[i + 1] = v + 1;
  indices[i + 2] = v + 2;
  indices[i + 3] = v;
  indices[i + 4] = v + 2;
  indices[i + 5] = v + 3;
}
