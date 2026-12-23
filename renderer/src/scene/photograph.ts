/** Studio photograph. Borrow the original meshes' buffers and atlas without changing
 * the lighting, camera, or background used for inspection. */
import {
  DepthTexture, DoubleSide, LinearMipmapLinearFilter, Matrix3, Matrix4, Mesh, MeshDepthMaterial, OrthographicCamera, PerspectiveCamera,
  PlaneGeometry, Scene, ShaderMaterial, Vector2, Vector3, WebGLRenderTarget, type WebGLRenderer, type BufferGeometry,
} from 'three';
import type { Vec3 } from '../core/types.ts';
import { immersion } from '../core/environment.ts';
import { immersionShader } from './immersion.ts';
import { defaultPhoto, defaultTilt, type Photo } from '../core/photo.ts';
export { defaultTilt } from '../core/photo.ts';
import type { BlockMeshObject } from './blockMesh.ts';
import { facing } from './framing.ts';
import { PortalMeshObject } from './portalMesh.ts';
import { SOURCE_HEIGHT } from '../core/fluids/fluidGeometry.ts';

const SHADOW_SIZE = 2048;
export const LAKE_LEVEL = -1 + SOURCE_HEIGHT - .001;

/** Reflect the eye and pitch across the fluid surface. Flip the off-centre lens too,
 * so a vertically reframed shot still meets its reflection exactly at the bank. */
export function lakeCamera(camera: PerspectiveCamera): PerspectiveCamera {
  const reflected = camera.clone();
  reflected.position.y = 2 * LAKE_LEVEL - camera.position.y;
  const q = camera.quaternion;
  reflected.quaternion.set(-q.x, q.y, -q.z, q.w);
  reflected.projectionMatrix.elements[9] *= -1;
  reflected.projectionMatrixInverse.copy(reflected.projectionMatrix).invert();
  reflected.updateMatrixWorld();
  return reflected;
}

const SKY_TINT = /* glsl */ `
  vec3 skyTint(vec3 c, vec3 ray, float daylight, float dusk) {
    float glow = exp(-6. * length(vec2(ray.x + .76, ray.y - .13)));
    c += vec3(.45, .23, .065) * glow;
    c = mix(c, c * vec3(.63,.91,1.1) + vec3(.03,.07,.22), daylight * .85);
    return mix(c, c * vec3(.68,.63,.9) + vec3(.04,.05,.21) - smoothstep(.015,.39,ray.y) * vec3(.22,.24,.31), dusk);
  }
`;

// Fade before supersampling and lens blur so leaves and sky in the same pixel
// contribute their own haze. A single depth sample after blur causes speckling.
const HORIZON = /* glsl */ `
uniform vec3 horizon;
uniform float daylight, dusk;
${SKY_TINT}
vec3 fadeTerrain(vec3 color, vec3 world) {
  if (horizon.z <= 0.) return color;
  float r = length(world.xz - horizon.xy);
  vec3 haze = skyTint(vec3(1.,.78,.56), normalize(world - cameraPosition), daylight, dusk);
  return mix(color, haze, smoothstep(.74, .98, r / horizon.z));
}
`;

// Only the lake's fluid layer gets this material. Glass and water in the house
// keep their own atlas and transparency, including in the mirrored view.
const WATER = /* glsl */ `
uniform sampler2D reflection;
uniform vec2 frameSize;
uniform vec3 sun;
${HORIZON}
varying vec3 world;

void main() {
  vec2 p = world.xz;
  vec3 view = normalize(cameraPosition - world);
  vec2 uv = gl_FragCoord.xy / frameSize;
  uv.y = 1. - uv.y;
  // Layered capillary ripples in block coordinates, fixed between exports.
  float a = sin(p.x * 1.6 + p.y * 8.2 + .8 * sin(p.x * 3.2 - p.y));
  float b = sin(p.x * 3.3 - p.y * 14.5 + sin(p.y * 4.6));
  float c = sin(p.x * 5.1 + p.y * 26. + 1.4 * cos(p.x + p.y * 6.));
  float swell = a + .48 * b + .21 * c;
  vec2 offset = vec2(.0019 * (b + c), .0042 * swell);
  vec3 reflected = texture2D(reflection, clamp(uv + offset, .001, .999)).rgb;
  float fresnel = pow(1. - clamp(view.y + .018 * swell, 0., 1.), 3.);
  vec3 deep = mix(vec3(.065,.32,.39), vec3(.04,.11,.24), dusk);
  vec3 water = mix(deep, reflected * vec3(.86,.96,1.), .34 + .59 * fresnel);
  vec3 normal = normalize(vec3(.038 * (a + c), 1., .061 * swell));
  float glint = pow(max(dot(reflect(-sun, normal), view), 0.), 200.);
  water += vec3(1.,.86,.57) * (glint * .74 + .034 * max(swell, 0.)) * (1. - dusk * .74);
  gl_FragColor = vec4(fadeTerrain(water, world), 1.);
}
`;

const VERTEX = /* glsl */ `
attribute vec4 tint;
attribute vec2 light;
varying vec2 vUv;
varying vec3 world;
varying vec3 colour;
varying vec2 levels;
void main() {
  world = (modelMatrix * vec4(position, 1.)).xyz;
  colour = tint.rgb;
  levels = light / 240.;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
}
`;

const FRAGMENT = /* glsl */ `
uniform sampler2D atlas;
uniform sampler2D depths;
uniform mat4 sunMatrix;
uniform vec3 sun;
uniform float subjectDistance;
uniform float shadowTexel;
uniform float fog;
${HORIZON}
uniform float clipBelow;
varying vec2 vUv;
varying vec3 world;
varying vec3 colour;
varying vec2 levels;

float sunlight(vec3 n) {
  vec3 p = (sunMatrix * vec4(world + n * shadowTexel * 1.7, 1.)).xyz * .5 + .5;
  if (any(greaterThan(abs(p - .5), vec3(.5)))) return 1.;
  vec2 stepUV = 1. / vec2(textureSize(depths, 0));
  float sum = 0.;
  for (int x = -2; x <= 2; x++) for (int y = -2; y <= 2; y++) {
    float d = textureLod(depths, p.xy + vec2(x, y) * stepUV * .84, 0.).r;
    sum += step(p.z - .00013, d);
  }
  return mix(sum / 25., 1., smoothstep(.44, .5, max(abs(p.x - .5), abs(p.y - .5))));
}

void main() {
  if (world.y < clipBelow) discard;
  vec3 n = normalize(cross(dFdx(world), dFdy(world)));
  vec4 texel = texture2D(atlas, vUv);
#ifdef CUTOUT
  if (texel.a < .5) discard;
#endif
  // Rebalance vanilla's baked directional shade, retaining its tint and corner occlusion.
  vec3 base = pow(texel.rgb, vec3(1. / 2.2)) * colour;
  base /= mix(1., dot(abs(n), vec3(.6, n.y > 0. ? 1. : .5, .8)), .76);
  float facingSun = max(0., dot(n, sun));
  float direct = sunlight(n) * (.16 + .84 * sqrt(facingSun));
  vec3 sky = vec3(.63, .71, .86) * (.45 + .55 * levels.x);
  vec3 lamp = vec3(.76, .41, .14) * pow(levels.y, 4.);
  vec3 key = mix(vec3(1.19, .76, .33), vec3(.72, .66, .6), daylight);
  vec3 lit = base * (sky * mix(vec3(1.), vec3(.62,.72,.99), dusk)
    + lamp * (1. + dusk * 1.8) + key * direct * (1. - dusk * .72));
  lit = pow(lit, vec3(1.04)) + vec3(.023, .019, .036);
  // Shoulder for sunlit sandstone and white petals.
  vec3 bright = max(lit - .78, 0.);
  lit = min(lit, .78) + bright / (1. + bright * 3.6);
  float distancePastHouse = max(0., length(world - cameraPosition) - subjectDistance - 4.);
  float haze = 1. - exp(-pow(distancePastHouse * fog / 49., 1.45));
  // Low mist gathers between stands of trees. Keep distant crowns slightly cooler.
  float high = smoothstep(6., 26., world.y);
  vec3 mist = mix(vec3(1., .82, .64), vec3(.72, .73, .8), high);
  mist += vec3(.14, .07, .015) * smoothstep(.43, .75, normalize(cameraPosition - world).x);
  mist = mix(mist, vec3(.82,.9,1.), daylight * .72);
  mist = mix(mist, vec3(.49,.53,.78), dusk);
  vec3 result = fadeTerrain(mix(lit, mist, haze), world);
#ifdef TRANSLUCENT
  gl_FragColor = vec4(result, texel.a);
#else
  gl_FragColor = vec4(result, 1.);
#endif
}
`;

const SCREEN_VERTEX = /* glsl */ `
  varying vec2 coord;
  void main() { coord = uv; gl_Position = vec4(position.xy, 1., 1.); }
`;

function sky(camera: PerspectiveCamera, daylight: number, dusk: number, rotation: number) {
  const material = new ShaderMaterial({
    depthWrite: false, depthTest: false,
    uniforms: {
      orientation: { value: new Matrix3().setFromMatrix4(new Matrix4().makeRotationY(rotation).multiply(camera.matrixWorld)) },
      projection: { value: camera.projectionMatrixInverse },
      daylight: { value: daylight },
      dusk: { value: dusk },
    },
    vertexShader: SCREEN_VERTEX,
    fragmentShader: /* glsl */ `
      varying vec2 coord;
      uniform mat3 orientation;
      uniform mat4 projection;
      uniform float daylight;
      uniform float dusk;
      ${SKY_TINT}
      float hash(vec2 p) {
        vec3 v = fract(p.xyx * vec3(.1031, .103, .0973));
        v += dot(v, v.yzx + 33.33);
        return fract((v.x + v.y) * v.z);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = smoothstep(0., 1., fract(p));
        return mix(mix(hash(i), hash(i + vec2(1,0)), f.x),
                   mix(hash(i + vec2(0,1)), hash(i + 1.), f.x), f.y);
      }
      float clouds(vec2 cell) {
        vec2 p = floor(cell) * .092;
        return .61 * noise(p) + .27 * noise(p * 2.6) + .12 * noise(p * 6.);
      }
      void main() {
        vec3 ray = normalize(orientation * (projection * vec4(coord * 2. - 1., 0., 1.)).xyz);
        float altitude = ray.y;
        float t = smoothstep(.015, .39, altitude);
        vec3 c = mix(vec3(1., .78, .56), vec3(.32, .62, .85), t);
        // Intersect an overhead cloud layer in world space. The same clouds move
        // towards the top of the frame when the camera looks farther down.
        if (altitude > .025) {
          vec2 cell = ray.xz / altitude * 19. + vec2(40., 4.);
          float bank = clouds(cell);
          float light = 1. - smoothstep(.45, .58, clouds(cell - vec2(1., 1.)));
          vec3 colour = mix(vec3(.84, .77, .78), vec3(1., .88, .71), light);
          colour += vec3(.11, .055, .02) * (1. - t);
          c = mix(c, colour, smoothstep(.52, .67, bank) * smoothstep(.025, .17, altitude) * .82);
        }
        gl_FragColor = vec4(skyTint(c, ray, daylight, dusk), 1.);
      }
    `,
  });
  const backdrop = new Mesh(new PlaneGeometry(2, 2), material);
  backdrop.frustumCulled = false;
  backdrop.renderOrder = -1;
  return backdrop;
}

/** Fit the house alone. The field must never influence its size in the photograph. */
export function photoCamera(geometries: readonly BufferGeometry[], size: Vec3, aspect: number, pitch = defaultTilt(size), settings = defaultPhoto(size), entrance = 0): PerspectiveCamera {
  const camera = new PerspectiveCamera(settings.fov, aspect, 0.1, 768);
  const direction = new Vector3(...facing(180 - settings.orbit + settings.rotation, pitch)).negate();
  const right = new Vector3().crossVectors(camera.up, direction).normalize();
  const up = new Vector3().crossVectors(direction, right);
  const half = Math.tan(camera.fov * Math.PI / 360);
  const horizontal = half * aspect * .81;
  const vertical = half * .64;
  // Each vertex imposes a minimum camera distance for each of the four frame edges.
  // Balance opposing edges to centre even an asymmetric roof or projecting porch.
  let left = -Infinity, rightEdge = -Infinity, bottom = -Infinity, top = -Infinity;
  const point = new Vector3();
  for (const geometry of geometries) {
    const vertices = geometry.getAttribute('position');
    for (let i = 0; i < vertices.count; i++) {
      point.fromBufferAttribute(vertices, i);
      const x = point.dot(right) / horizontal;
      const y = point.dot(up) / vertical;
      const z = point.dot(direction);
      left = Math.max(left, z - x);
      rightEdge = Math.max(rightEdge, z + x);
      bottom = Math.max(bottom, z - y);
      top = Math.max(top, z + y);
    }
  }
  if (!Number.isFinite(left)) throw new Error('Show some blocks before taking a photograph.');
  const target = right.multiplyScalar((rightEdge - left) * horizontal / 2).addScaledVector(up, (top - bottom) * vertical / 2);
  const reach = Math.max(rightEdge + left, top + bottom) / 2;
  camera.position.copy(target).addScaledVector(direction, reach);
  camera.far = Math.max(camera.far, camera.position.length() + 3 * Math.max(...size));
  camera.lookAt(target);
  camera.zoom = settings.zoom / 100;
  if (settings.preset === 'detail') {
    // Aim the crop at the actual front steps, even on an asymmetric facade.
    const door = new Vector3(Math.floor(size[0] / 2) + entrance + .5, Math.min(3, size[1] * .32), size[2] - .5);
    camera.lookAt(door.clone().lerp(camera.position.clone().addScaledVector(direction, -reach), .12));
  }
  camera.setViewOffset(100 * aspect, 100, -settings.panX * aspect, -settings.panY, 100 * aspect, 100);
  camera.updateMatrixWorld();
  return camera;
}

export interface PhotoScene {
  readonly entrance?: number;
  readonly settings?: Photo;
  readonly pitch?: number;
  readonly house: BlockMeshObject;
  readonly landscape: BlockMeshObject;
  readonly size: Vec3;
}

/** Borrow the block buffers and bake the stationary sun shadow once per scene. */
export function litScene(renderer: WebGLRenderer, house: BlockMeshObject, size: Vec3, settings: Photo,
  camera: PerspectiveCamera, landscape?: BlockMeshObject, reflection?: WebGLRenderTarget, frameSize?: Vector2) {
  const daylight = settings.light === 'Clear day' ? 1 : settings.light === 'Misty morning' ? .5 : 0;
  const dusk = settings.light === 'Blue hour' ? 1 : 0;
  const sun = new Vector3(...facing(180 - settings.sun + settings.rotation, settings.elevation)).negate();
  const center = new Vector3(size[0] / 2, size[1] / 2, size[2] / 2);
  const radius = Math.max(31, ...size.map(n => n * 1.4));
  const sunDistance = Math.max(140, radius);
  const sunCamera = new OrthographicCamera(-radius, radius, radius, -radius, .1, 2 * sunDistance);
  sunCamera.position.copy(center).addScaledVector(sun, sunDistance);
  sunCamera.lookAt(center);
  sunCamera.updateMatrixWorld();
  const shadow = new WebGLRenderTarget(SHADOW_SIZE, SHADOW_SIZE, { depthTexture: new DepthTexture(SHADOW_SIZE, SHADOW_SIZE) });
  const shared = {
    depths: { value: shadow.depthTexture },
    sunMatrix: { value: new Matrix4().multiplyMatrices(sunCamera.projectionMatrix, sunCamera.matrixWorldInverse) },
    sun: { value: sun },
    horizon: { value: new Vector3(center.x, center.z, 0) },
    fog: { value: settings.fog / 100 },
    daylight: { value: daylight },
    dusk: { value: dusk },
    clipBelow: { value: -1000 },
    shadowTexel: { value: 2 * radius / SHADOW_SIZE },
    subjectDistance: { value: camera.position.distanceTo(center) },
  };
  const casters = new Scene();
  const scene = new Scene();
  const materials: (MeshDepthMaterial | ShaderMaterial)[] = [];
  let water: Mesh | undefined;
  function dispose() {
    shadow.dispose();
    for (const material of materials) material.dispose();
  }
  const previous = renderer.getRenderTarget();
  try {
    // End portal surfaces keep their own starfield shader.
    for (const child of house.children) {
      if (child instanceof PortalMeshObject) for (const surface of child.children) scene.add(surface.clone());
    }
    for (const source of landscape ? [house, landscape] : [house]) {
      for (const layer of source.blockLayers) {
        const { defines, uniforms, transparent } = layer.material;
        const atlas = uniforms['atlas']!;
        if (reflection && source === landscape && transparent) {
          const material = new ShaderMaterial({
            uniforms: { ...shared, reflection: { value: reflection.texture }, frameSize: { value: frameSize } },
            vertexShader: VERTEX, fragmentShader: WATER,
          });
          materials.push(material);
          water = new Mesh(layer.geometry, material);
          water.position.copy(source.position);
          water.quaternion.copy(source.quaternion);
          continue;
        }
        if (!transparent) {
          const depth = new MeshDepthMaterial({ side: DoubleSide, map: atlas.value, alphaTest: 'CUTOUT' in defines ? .5 : 0 });
          materials.push(depth);
          const caster = new Mesh(layer.geometry, depth);
          caster.position.copy(source.position);
          caster.quaternion.copy(source.quaternion);
          casters.add(caster);
        }
        const material = new ShaderMaterial({
          uniforms: { atlas, ...shared }, defines, transparent, vertexShader: VERTEX, fragmentShader: FRAGMENT,
        });
        materials.push(material);
        const mesh = new Mesh(layer.geometry, material);
        mesh.position.copy(source.position);
        mesh.quaternion.copy(source.quaternion);
        mesh.renderOrder = layer.renderOrder;
        mesh.onBeforeRender = layer.onBeforeRender;
        scene.add(mesh);
      }
    }
    renderer.setRenderTarget(shadow);
    renderer.render(casters, sunCamera);
    return { scene, water, shared, daylight, dusk, center, dispose };
  } catch (e) {
    dispose();
    throw e;
  } finally {
    renderer.setRenderTarget(previous);
  }
}

export function renderPhotograph(renderer: WebGLRenderer, { house, landscape, size, pitch, entrance, settings = defaultPhoto(size) }: PhotoScene, aspect: number): void {
  const camera = photoCamera(house.blockLayers.map(layer => layer.geometry), size, aspect, pitch ?? settings.tilt, settings, entrance);
  const pass = photographPass(renderer, { house, landscape, size, settings }, camera);
  try { pass.draw(); } finally { pass.dispose(); }
}

/** Keep the static shadow, scenery and render targets alive as the orbit camera moves. */
export function photographPass(renderer: WebGLRenderer, { house, landscape, size, settings = defaultPhoto(size) }: PhotoScene,
  camera: PerspectiveCamera, horizonRadius = 0) {
  // Alpha-tested flowers and leaves have edges inside their triangles, where MSAA
  // can't help. Render at double resolution, then average each 2x2 group by filtering.
  const { width, height } = renderer.getDrawingBufferSize(new Vector2());
  const longest = Math.max(width, height);
  const supersample = horizonRadius ? longest >= 1080 : longest <= 1500;
  const scale = supersample && longest * 2 <= renderer.capabilities.maxTextureSize ? 2 : 1;
  const frameWidth = width * scale;
  const frameHeight = height * scale;
  const reflection = settings.landscape === 'lake' || settings.landscape === 'desert' ? new WebGLRenderTarget(width, height) : undefined;
  const light = litScene(renderer, house, size, settings, camera, landscape, reflection, new Vector2(frameWidth, frameHeight));
  const { scene, water, shared, daylight, dusk, center } = light;
  shared.horizon.value.z = horizonRadius;
  const backdrop = sky(camera, daylight, dusk, settings.rotation * Math.PI / 180);
  scene.add(backdrop);
  const frame = new WebGLRenderTarget(frameWidth, frameHeight, {
    depthTexture: new DepthTexture(frameWidth, frameHeight),
    generateMipmaps: true,
    minFilter: LinearMipmapLinearFilter,
  });
  // Preserve crisp block detail throughout the house, including the closest step
  // and the farthest roof corner. Soften only foliage beyond that depth interval.
  const gaze = new Vector3();
  const focus = new Vector2();
  const surface = size[1] * immersion(settings) / 100;
  const finish = new ShaderMaterial({
    uniforms: {
      frame: { value: frame.texture },
      invP: { value: camera.projectionMatrixInverse },
      eyeWorld: { value: camera.matrixWorld },
      surface: { value: surface },
      highSun: { value: dusk ? .35 : 1 },
      depth: { value: frame.depthTexture },
      clip: { value: new Vector2(camera.near, camera.far) },
      focus: { value: focus },
      lod: { value: Math.log2(scale) },
      softness: { value: Math.min(1, height / 1500) },
      grade: { value: new Vector3(1 + settings.warmth / 200, 1, 1 - settings.warmth / 160).multiplyScalar(2 ** (settings.exposure / 10)) },
    },
    depthTest: false, depthWrite: false,
    vertexShader: SCREEN_VERTEX,
    fragmentShader: /* glsl */ `
      varying vec2 coord;
      uniform sampler2D frame;
      uniform sampler2D depth;
      uniform vec2 clip;
      uniform vec2 focus;
      uniform float lod;
      uniform float softness;
      uniform vec3 grade;
      uniform mat4 invP, eyeWorld;
      ${surface > 0 ? immersionShader : ''}
      void main() {
        float z = texture2D(depth, coord).r;
        float distance = clip.x * clip.y / mix(clip.y, clip.x, z);
        float blur = smoothstep(0., 38., abs(distance - focus.x) - focus.y);
        vec3 colour = textureLod(frame, coord, lod + blur * softness * 1.28).rgb;
        vec3 glow = textureLod(frame, coord, lod + 4.).rgb;
        colour += max(glow - .57, 0.) * vec3(.15, .105, .055);
        float falloff = smoothstep(.26, .78, length(coord - .5));
        ${surface > 0 ? 'colour = oceanTint(colour, z, coord);' : ''}
        gl_FragColor = vec4(colour * grade * (1. - .13 * falloff), 1.);
      }
    `,
  });
  const skyMaterial = backdrop.material;
  const orientation = skyMaterial.uniforms['orientation']!.value as Matrix3;
  const rotation = new Matrix4().makeRotationY(settings.rotation * Math.PI / 180);
  const transform = new Matrix4();
  function draw() {
    const previous = renderer.getRenderTarget();
    camera.getWorldDirection(gaze);
    shared.subjectDistance.value = camera.position.distanceTo(center);
    focus.set(gaze.dot(center) - gaze.dot(camera.position),
      .5 * (size[0] * Math.abs(gaze.x) + size[1] * Math.abs(gaze.y) + size[2] * Math.abs(gaze.z)));
    try {
      if (reflection && water) {
        const mirror = lakeCamera(camera);
        orientation.setFromMatrix4(transform.multiplyMatrices(rotation, mirror.matrixWorld));
        skyMaterial.uniforms['projection']!.value = mirror.projectionMatrixInverse;
        shared.clipBelow.value = LAKE_LEVEL;
        renderer.setRenderTarget(reflection);
        renderer.render(scene, mirror);
        shared.clipBelow.value = -1000;
        scene.add(water);
      }
      orientation.setFromMatrix4(transform.multiplyMatrices(rotation, camera.matrixWorld));
      skyMaterial.uniforms['projection']!.value = camera.projectionMatrixInverse;
      renderer.setRenderTarget(frame);
      renderer.render(scene, camera);
      renderer.setRenderTarget(previous);
      backdrop.material = finish;
      renderer.render(backdrop, camera);
    } finally {
      backdrop.material = skyMaterial;
      if (water) scene.remove(water);
      renderer.setRenderTarget(previous);
    }
  }
  function dispose() {
    light.dispose();
    reflection?.dispose();
    frame.dispose();
    backdrop.geometry.dispose();
    skyMaterial.dispose();
    finish.dispose();
  }
  return { draw, dispose };
}
