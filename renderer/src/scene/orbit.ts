import { LinearMipmapLinearFilter, Mesh, PlaneGeometry, ShaderMaterial, Vector2, Vector3, WebGLRenderTarget, type PerspectiveCamera, type WebGLRenderer } from 'three';
import type { Orbit } from '../core/orbit.ts';
import { defaultPhoto, lighting } from '../core/photo.ts';
import type { Vec3 } from '../core/types.ts';
import type { BlockMeshObject } from './blockMesh.ts';
import { litScene, photographPass, type PhotoScene } from './photograph.ts';
import { landscapeLayout, type OrbitClearance } from '../core/landscapes.ts';
import { orbitCamera } from './orbitCamera.ts';

/** A seamless studio floor that receives shadows without hiding any blocks.
 * In technical mode the background stays neutral, with no floor or cast shadow. */
export function orbitScene(renderer: WebGLRenderer, house: BlockMeshObject, size: Vec3, aspect: number, orbit: Orbit,
  photograph: (settings: PhotoScene['settings'], clearance: OrbitClearance) => PhotoScene) {
  const { style, background, landscape, light: preset } = orbit;
  const { place, bounds, clearance, tilt, setLens } = orbitCamera(house.blockLayers.map(layer => layer.geometry), aspect, orbit);
  const camera = place(0);
  if (background === 'scenic') {
    if (!landscape || !preset) throw Error('Choose a landscape and lighting.');
    const settings = { ...defaultPhoto(size), landscape, light: preset, ...lighting[preset] };
    // Snow and ice need headroom for direct sun and the reflection highlights.
    if (landscape === 'glacier' || landscape === 'winter') settings.exposure -= 2;
    const terrain = photograph(settings, clearance);
    const pass = photographPass(renderer, terrain, camera, landscapeLayout(size, settings, clearance).west);
    return { tilt, setLens, draw(turn: number) { place(turn); pass.draw(); }, dispose: pass.dispose };
  }
  const technical = style === 'technical';
  const light = litScene(renderer, house, size, {
    ...defaultPhoto(size), ...lighting[technical ? 'Clear day' : 'Golden hour'],
    light: technical ? 'Clear day' : 'Golden hour', elevation: technical ? 58 : 36, fog: 0,
  }, camera);
  if (background && background !== 'studio') {
    const pass = paperPass(renderer, light, background);
    return { tilt, setLens, draw(turn: number) { pass.draw(place(turn)); }, dispose: pass.dispose };
  }
  const material = new ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: {
      ...light.shared, technical: { value: technical }, ground: { value: bounds.min.y },
      eye: { value: camera.matrixWorld }, lens: { value: camera.projectionMatrixInverse },
    },
    vertexShader: `
      varying vec2 coord;
      void main() { coord = uv; gl_Position = vec4(position.xy, 1., 1.); }
    `,
    fragmentShader: `
      varying vec2 coord;
      uniform mat4 eye, lens, sunMatrix;
      uniform sampler2D depths;
      uniform bool technical;
      uniform float ground;
      void main() {
        vec2 uv = coord - .5;
        float glow = exp(-3.8 * dot(uv, uv));
        vec3 color = mix(vec3(.09,.13,.18), vec3(.29,.39,.46), glow);
        if (!technical) {
          float horizon = smoothstep(.28, .98, coord.y);
          color = mix(vec3(.28,.29,.35), vec3(.11,.15,.24), horizon)
                + glow * vec3(.36,.30,.24);
          vec3 ray = mat3(eye) * (lens * vec4(uv * 2., 0., 1.)).xyz;
          if (ray.y < -.0001) {
            vec3 point = cameraPosition + ray * ((ground - cameraPosition.y) / ray.y);
            vec3 p = (sunMatrix * vec4(point, 1.)).xyz * .5 + .5;
            if (all(lessThan(abs(p - .5), vec3(.5)))) {
              float shade = 0.;
              vec2 pixel = 1. / vec2(textureSize(depths, 0));
              for (int x = -2; x <= 2; x++) for (int y = -2; y <= 2; y++) {
                float d = textureLod(depths, p.xy + pixel * vec2(x,y) * 2., 0.).r;
                shade += step(d + .0001, p.z);
              }
              color *= 1. - .013 * shade;
            }
          }
        }
        gl_FragColor = vec4(color, 1.);
      }
    `,
  });
  const backdrop = new Mesh(new PlaneGeometry(2, 2), material);
  backdrop.frustumCulled = false;
  backdrop.renderOrder = -1;
  light.scene.add(backdrop);
  return {
    tilt, setLens,
    draw(turn: number) {
      renderer.render(light.scene, place(turn));
    },
    dispose() {
      backdrop.geometry.dispose();
      material.dispose();
      light.dispose();
    },
  };
}

/** The site's guide paper uses a 24px grid and a 14px offset, 12px blur at
 * 360px high. Composite in screen space so the paper never moves with the lens. */
function paperPass(renderer: WebGLRenderer, light: ReturnType<typeof litScene>, background: string) {
  const { width, height } = renderer.getDrawingBufferSize(new Vector2());
  const frame = new WebGLRenderTarget(width, height, {
    generateMipmaps: true, minFilter: LinearMipmapLinearFilter, samples: 4,
  });
  const grid = background === 'grid';
  const rgb = grid ? 0xeef1e5 : parseInt(background.slice(1), 16);
  const material = new ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: {
      frame: { value: frame.texture }, grid: { value: grid },
      paper: { value: new Vector3(rgb >> 16, (rgb >> 8) & 255, rgb & 255).divideScalar(255) },
      page: { value: new Vector2(360 * width / height, 360) },
      blur: { value: Math.log2(12 * height / 360) },
    },
    vertexShader: `
      varying vec2 coord;
      void main() { coord = uv; gl_Position = vec4(position.xy, 1., 1.); }
    `,
    fragmentShader: `
      varying vec2 coord;
      uniform vec2 page;
      uniform vec3 paper;
      uniform bool grid;
      uniform float blur;
      uniform sampler2D frame;
      void main() {
        vec3 color = paper;
        if (grid) {
          vec2 p = vec2(coord.x, 1. - coord.y) * page;
          vec2 dist = abs(mod(p + 11.5, 24.) - 12.);
          vec2 line = 1. - smoothstep(.5 - .5 * fwidth(p), .5 + .5 * fwidth(p), dist);
          vec3 ink = vec3(84.,107.,53.) / 255.;
          color = mix(mix(color, ink, line.x * 16./255.), ink, line.y * 16./255.);
        }
        float shadow = 0.;
        for (int x=-1; x<=1; x++) for (int y=-1; y<=1; y++) {
          vec2 sampleAt = coord + (vec2(x,y) * 12. + vec2(0.,14.)) / page;
          shadow += textureLod(frame, sampleAt, blur).a;
        }
        color = mix(color, vec3(24.,37.,16.) / 255., shadow * (32. / 255. / 9.));
        vec4 build = textureLod(frame, coord, 0.);
        gl_FragColor = vec4(build.rgb + color * (1. - build.a), 1.);
      }
    `,
  });
  const sheet = new Mesh(new PlaneGeometry(2, 2), material);
  sheet.frustumCulled = false;
  return {
    draw(camera: PerspectiveCamera) {
      const previous = renderer.getRenderTarget();
      const alpha = renderer.getClearAlpha();
      try {
        renderer.setClearAlpha(0);
        renderer.setRenderTarget(frame);
        renderer.render(light.scene, camera);
      } finally {
        renderer.setRenderTarget(previous);
        renderer.setClearAlpha(alpha);
      }
      renderer.render(sheet, camera);
    },
    dispose() {
      frame.dispose();
      sheet.geometry.dispose();
      material.dispose();
      light.dispose();
    },
  };
}
