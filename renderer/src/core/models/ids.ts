/** Resource IDs and the asset paths they live at. IDs without a namespace are `minecraft:`. */

export function namespaced(id: string): string {
  return id.includes(':') ? id : `minecraft:${id}`;
}

function split(id: string): [namespace: string, path: string] {
  const full = namespaced(id);
  const colon = full.indexOf(':');
  return [full.slice(0, colon), full.slice(colon + 1)];
}

/** `minecraft:block/stone` → `assets/minecraft/models/block/stone.json` */
export function modelPath(modelId: string): string {
  const [ns, path] = split(modelId);
  return `assets/${ns}/models/${path}.json`;
}

/** `minecraft:block/stone` → `assets/minecraft/textures/block/stone.png` */
export function texturePath(textureId: string): string {
  const [ns, path] = split(textureId);
  return `assets/${ns}/textures/${path}.png`;
}

/** `minecraft:oak_stairs` → `assets/minecraft/blockstates/oak_stairs.json` */
export function blockstatePath(blockName: string): string {
  const [ns, path] = split(blockName);
  return `assets/${ns}/blockstates/${path}.json`;
}
