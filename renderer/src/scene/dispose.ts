import type { Material, Object3D } from 'three';

/** Frees the GPU resources of an object tree's geometries, materials and their textures. */
export function disposeObject(root: Object3D): void {
  root.traverse((node) => {
    const mesh = node as Partial<{ geometry: { dispose(): void }; material: Material | Material[] }>;
    mesh.geometry?.dispose();
    const materials = mesh.material === undefined ? [] : Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      for (const value of Object.values(material)) {
        if (value !== null && typeof value === 'object' && (value as { isTexture?: boolean }).isTexture) {
          (value as { dispose(): void }).dispose();
        }
      }
      material.dispose();
    }
  });
}
