/**
 * Things drawn over the content: the selected block's outline and the markers for invisible
 * blocks. Built from plain boxes in world coordinates; the Viewer shows them with `setOverlay`.
 */

import {
  BufferGeometry,
  CanvasTexture,
  Color,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  SRGBColorSpace,
  Sprite,
  SpriteMaterial,
  type Object3D,
} from 'three';

/** A box in world coordinates: [x0, y0, z0, x1, y1, z1]. */
export type WorldBox = readonly [number, number, number, number, number, number];

/** Overlays draw after every content layer. */
const OVERLAY_ORDER = 10;

/** The 12 edges of a box as 24 vertices (x, y, z each), grown by `grow` on every side. */
function boxEdges(box: WorldBox, grow: number, out: number[]): void {
  const x = [box[0] - grow, box[3] + grow];
  const y = [box[1] - grow, box[4] + grow];
  const z = [box[2] - grow, box[5] + grow];
  const corner = (i: number): [number, number, number] => [x[i & 1]!, y[(i >> 1) & 1]!, z[(i >> 2) & 1]!];
  for (let i = 0; i < 8; i++) {
    for (const bit of [1, 2, 4]) {
      if (i & bit) continue;
      out.push(...corner(i), ...corner(i | bit));
    }
  }
}

/**
 * The selected block's outline, as the game draws it: thin dark lines along each box of the
 * block's shape. The part behind other blocks shows faintly, so the selection is never lost.
 */
export function createSelectionOutline(boxes: readonly WorldBox[]): Object3D {
  const positions: number[] = [];
  for (const box of boxes) boxEdges(box, 0.004, positions);
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  const group = new Group();
  group.name = 'selection';
  const front = new LineSegments(geometry, new LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.85, depthTest: true }));
  const hidden = new LineSegments(geometry, new LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthTest: false }));
  front.renderOrder = OVERLAY_ORDER + 1;
  hidden.renderOrder = OVERLAY_ORDER;
  group.add(hidden, front);
  return group;
}

export interface Marker {
  readonly box: WorldBox;
  /** Picks the colour and the label. */
  readonly kind: string;
}

export interface MarkerStyle {
  readonly color: number;
  readonly label: string;
}

/**
 * Coloured outlines for invisible blocks, each with a small label floating at its centre
 * (labels only up to `maxLabels`, so a field of light blocks stays readable and cheap).
 */
export function createMarkers(markers: readonly Marker[], styleOf: (kind: string) => MarkerStyle, maxLabels = 400): Object3D {
  const group = new Group();
  group.name = 'invisible blocks';
  if (markers.length === 0) return group;
  const positions: number[] = [];
  const colors: number[] = [];
  const color = new Color();
  for (const marker of markers) {
    const start = positions.length;
    boxEdges(marker.box, 0.01, positions);
    color.setHex(styleOf(marker.kind).color, SRGBColorSpace);
    for (let i = start; i < positions.length; i += 3) colors.push(color.r, color.g, color.b);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  const lines = new LineSegments(geometry, new LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95 }));
  lines.renderOrder = OVERLAY_ORDER;
  group.add(lines);

  if (markers.length <= maxLabels) {
    const materials = new Map<string, SpriteMaterial>();
    for (const marker of markers) {
      let material = materials.get(marker.kind);
      if (material === undefined) {
        material = labelMaterial(styleOf(marker.kind));
        materials.set(marker.kind, material);
      }
      const sprite = new Sprite(material);
      const image = material.map!.image as HTMLCanvasElement;
      const height = 0.32;
      sprite.scale.set((height * image.width) / image.height, height, 1);
      const b = marker.box;
      sprite.position.set((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2);
      sprite.renderOrder = OVERLAY_ORDER + 2;
      group.add(sprite);
    }
  }
  return group;
}

function labelMaterial(style: MarkerStyle): SpriteMaterial {
  const scale = 2;
  const font = `600 ${12 * scale}px system-ui, sans-serif`;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d')!;
  context.font = font;
  const width = Math.ceil(context.measureText(style.label).width) + 10 * scale;
  canvas.width = width;
  canvas.height = 18 * scale;
  context.font = font;
  context.fillStyle = 'rgba(15, 17, 20, 0.78)';
  context.beginPath();
  context.roundRect(0, 0, canvas.width, canvas.height, 4 * scale);
  context.fill();
  context.fillStyle = `#${style.color.toString(16).padStart(6, '0')}`;
  context.textBaseline = 'middle';
  context.fillText(style.label, 5 * scale, canvas.height / 2 + scale);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return new SpriteMaterial({ map: texture, depthTest: false, transparent: true });
}

/** Frees an overlay's geometries, materials and textures. */
export function disposeOverlay(object: Object3D | undefined): void {
  object?.traverse((child) => {
    const node = child as Partial<LineSegments & Sprite>;
    node.geometry?.dispose();
    const material = node.material;
    for (const m of Array.isArray(material) ? material : material === undefined ? [] : [material]) {
      (m as SpriteMaterial).map?.dispose();
      m.dispose();
    }
  });
}
