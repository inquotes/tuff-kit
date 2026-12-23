/** Repeatable Studio locations in block coordinates, planted around the Build's outer walls. */
import type { BlockState, BlockVolume, Vec3 } from './types.ts';
import type { TintResolver } from './tint/index.ts';
import { isAir } from './mesh/sources.ts';
import { defaultPhoto, landscapes, type Photo } from './photo.ts';

import { openTerrain } from './biomes.ts';
import { blendHeight, groundProfile } from './ground.ts';

const RADIUS = 80;
export const TERRAIN_CELLS = 12_000_000;

// Apply the season only to scenery. A tree or hedge in the Schematic keeps its original tint.
const fallColours: Record<string, number> = {
  'minecraft:oak_leaves': 0xee732d, 'minecraft:dark_oak_leaves': 0xc24128,
  'minecraft:birch_leaves': 0xffc443, 'minecraft:leaf_litter': 0xf69841,
  'minecraft:grass_block': 0xb0aa59, 'minecraft:short_grass': 0xc1ae53, 'minecraft:fern': 0xc99241,
};

export function landscapeTint(landscape: Photo['landscape'], normal: TintResolver): TintResolver {
  if (landscape !== 'autumn') return normal;
  return (state, index) => fallColours[state.name] ?? normal(state, index);
}

/** Two broken ridgelines. The tallest summits are set back behind the closer crags. */
function mountains(x: number, z: number, wx: number, wz: number, edge: number, towardsCamera: number, seed: number): number {
  const radius = Math.hypot(x, z);
  if (edge < 7 || towardsCamera > .3 * radius) return 0;
  const bearing = Math.atan2(wx - seed, wz) + .044 * Math.sin(wx / 8 + wz / 13);
  const ridge = (frequency: number, phase: number) => 1 - Math.abs(Math.sin(frequency * bearing + phase + seed));
  const spine = 69 + 5 * Math.cos(bearing * 7) + 2 * Math.sin(wx / 4 - wz / 3);
  const peaks = 23 + 18 * ridge(5, .6) + 9 * ridge(9, 2) + 6 * Math.cos(bearing * 4 - .7)
    + 4 * ridge(17, 1) - 1.12 * Math.abs(radius - spine);
  const cliffs = 11 + 16 * ridge(5, 1.1) - 1.35 * Math.abs(radius - 44 - 4 * Math.sin(wx / 6 + wz / 4));
  const crags = Math.sin(wx * .83 + wz * .43) + Math.sin(wz * .9) + noise(wx, wz, 44) * 2;
  const fade = Math.min(1, (edge - 7) / 18, (.3 - towardsCamera / radius) * 3);
  return Math.floor(Math.max(0, Math.max(peaks, cliffs) + crags) * fade);
}

// Coordinate noise keeps the distant landscape stable when a different clearing is cut.
function noise(x: number, z: number, salt = 0): number {
  let n = Math.imul(x, 374761393) + Math.imul(z, 668265263) + salt * 1274126177;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/** Continue an existing path, then try front steps or the southernmost door. */
export function approach(build: BlockVolume): number {
  const [w, h, d] = build.size;
  const centre = Math.floor(w / 2);
  for (const suffix of [':dirt_path', '_stairs', '_door']) {
    const rows = suffix === '_door' ? d : suffix === '_stairs' ? 2 : 1;
    for (let z = d - 1; z >= Math.max(0, d - rows); z--) {
      const xs: number[] = [];
      for (let x = 0; x < w; x++) {
        for (let y = 0; y < Math.min(h, suffix === '_door' ? 5 : 1); y++) {
          const state = build.states[build.cells[x + w * (z + d * y)]!]!;
          if (state.name.endsWith(suffix)) {
            xs.push(x);
            break;
          }
        }
      }
      if (xs.length) return xs[Math.floor(xs.length / 2)]! - centre;
    }
  }
  return 0;
}

/** Trace the two visible outside edges at planting height. Stay out of enclosed
 * courtyards and recesses under low overhangs, even when the Schematic includes air. */
function gardenBorder(build: BlockVolume) {
  const [w, h, d] = build.size;
  const south = new Int16Array(w).fill(-1);
  const east = new Int16Array(d).fill(-1);
  const steps = new Set<number>();
  for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) {
    for (let y = 0; y < Math.min(h, 4); y++) {
      const { name } = build.states[build.cells[x + w * (z + y * d)]!]!;
      if (isAir(name)) continue;
      south[x] = z;
      east[z] = x;
      if ((y === 0 && name.endsWith('_stairs')) || name.endsWith('_door')) steps.add(x + z * w);
    }
  }
  return (x: number, z: number): number => {
    const front = south[x] ?? -1;
    const side = east[z] ?? -1;
    const dz = front >= 0 && z > front ? z - front : Infinity;
    const dx = side >= 0 && x > side ? x - side : Infinity;
    if ((dz <= 3 && steps.has(x + front * w)) || (dx <= 3 && steps.has(side + z * w))) return 0;
    return Math.min(dx, dz);
  };
}

/** The camera can move within a sector without rebuilding the terrain. */
function sector(photo: Photo): number {
  return (Math.round((photo.orbit - photo.rotation) / 45) + 16) % 8;
}

/** Keep tall scenery below the line from the orbit to the nearest base corner. */
export interface OrbitClearance { radius: number; height: number }

export function landscapeKey(p: Photo, orbit?: OrbitClearance): string {
  if (orbit) return ['orbit2', orbit.radius, orbit.height, p.landscape, p.ground, p.surface,
    p.relief, p.vegetation, p.variation, p.east, p.south, p.rotation].join('/');
  if (p.terrain) return ['file', p.terrain, p.east, p.south, p.rotation, sector(p), p.fov < 43].join('/');
  return [p.landscape, p.ground, p.surface, p.relief, p.vegetation, p.variation, p.east, p.south, p.rotation, sector(p), p.fov < 43].join('/');
}

// A shallow camera may be several footprints away. Extend only the side facing the lens.
export function landscapeReach([w,h,d]: Vec3, photo: Photo, world = false) {
  const angle = (sector(photo) * 45 + (world ? photo.rotation : 0)) * Math.PI / 180;
  const a = Math.sin(angle), b = Math.cos(angle);
  const foreground = Math.ceil(Math.max(w, d, h * .68) * (photo.fov < 43 ? 4.1 : 2.95)) + 8;
  const radius = Math.max(RADIUS, Math.ceil(Math.max(w,d) / 2) + 24);
  const reach = (axis: number) => Math.max(radius, axis > .1 ? foreground : axis < -.1 ? 0 : Math.ceil(foreground * .46));
  return { a, b, west: reach(-a), north: reach(-b), east: reach(a), south: reach(b) };
}

/** Plan before inspecting the Build or allocating any volume-sized arrays.
 * Preserve the camera footprint, trading distant peak height for coverage. */
export function landscapeLayout(size: Vec3, photo: Photo, orbit?: OrbitClearance) {
  if (!size.every(n => Number.isSafeInteger(n) && n > 0)) throw new Error('Empty or invalid landscape dimensions.');
  // A low orbit sees the ground near the eye. A steep one looks across the
  // clearing from above. Limit extra foreground to a 36-layer terrain budget.
  const foreground = orbit ? Math.ceil(Math.max(orbit.radius * 1.15, orbit.height * .95)) : 0;
  const budget = Math.floor((Math.sqrt(TERRAIN_CELLS / 36) - 1) / 2);
  const radius = Math.max(RADIUS, Math.ceil(Math.hypot(size[0], size[2]) / 2) + 62, Math.min(foreground, budget));
  const reach = orbit ? { a: 0, b: 0, west: radius, east: radius, north: radius, south: radius }
    : landscapeReach(size, photo);
  const width = reach.west + reach.east + 1, depth = reach.north + reach.south + 1;
  const open = ['glacier', 'badlands', 'ocean'].includes(photo.landscape);
  const preferred = photo.landscape === 'valley' ? 64 : photo.landscape === 'ocean' ? 20 : open ? 42 : 36;
  const height = Math.min(preferred, Math.floor(TERRAIN_CELLS / (width * depth)));
  if (height < (open ? 10 : 24))
    throw new Error('This view needs too much terrain. Try a wider field of view, a different angle or a smaller landscape from the library.');
  return { ...reach, width, depth, height, open };
}

export function landscapeVolume(build: BlockVolume, photo = defaultPhoto(build.size), orbit?: OrbitClearance): BlockVolume {
  const layout = landscapeLayout(build.size, photo, orbit);
  const { a, b, west, north, east, south, width, depth, open } = layout;
  const [w, , d] = build.size;
  const footprint = Math.hypot(w, d) / 2;
  function ceiling(x: number, z: number, margin = 0) {
    if (!orbit) return Infinity;
    const r = Math.hypot(x, z) - margin;
    if (r > orbit.radius + 2) return Infinity;
    return Math.max(0, Math.floor((r - footprint) * orbit.height / Math.max(1, orbit.radius - footprint)));
  }
  const profile = groundProfile(build, photo.ground);
  const height = Math.max(layout.height, (profile?.high ?? 0) + 1);
  if (height * width * depth > TERRAIN_CELLS)
    throw new Error('The edge is too tall for this landscape. Choose Level clearing or a wider field of view.');
  const cx = Math.floor(w / 2);
  const cz = Math.floor(d / 2);
  const cos = Math.round(Math.cos(photo.rotation * Math.PI / 180));
  const sin = Math.round(Math.sin(photo.rotation * Math.PI / 180));
  const seed = photo.variation * 113;
  const area = width * depth;
  const states: BlockState[] = [];
  const palette = new Map<string, number>();
  function block(id: string, properties: Record<string, string> = {}): number {
    const key = id + JSON.stringify(properties);
    const existing = palette.get(key);
    if (existing !== undefined) return existing;
    const index = states.push({ name: 'minecraft:' + id, properties }) - 1;
    palette.set(key, index);
    return index;
  }
  block('air');
  const cells = new Uint32Array(area * height);
  const index = (x: number, z: number) => x + west + width * (z + north);
  const put = (x: number, y: number, z: number, id: number) => {
    if (x >= -west && x <= east && z >= -north && z <= south && y >= 0 && y < height) cells[index(x, z) + area * y] = id;
  };
  const field: BlockVolume = {
    origin: [cx - west, -1, cz - north], size: [width, height, depth], states, cells,
    regionOf: new Uint16Array(cells.length), regionNames: [landscapes[photo.landscape]], blockEntities: new Map(), entities: [], warnings: [],
  };
  if (open) {
    const terrain = openTerrain(photo, height, block, put);
    for (let z = -north; z <= south; z++) for (let x = -west; x <= east; x++) {
      const wx = x * cos + z * sin + photo.east + seed;
      const wz = z * cos - x * sin + photo.south;
      const dist = Math.hypot(Math.max(0, -cx - x, x - (w-cx-1)), Math.max(0, -cz - z, z - (d-cz-1)));
      const facing = orbit ? -1 : (x*a + z*b) / Math.max(1, Math.hypot(x,z));
      terrain(x, z, wx, wz, dist, profile?.at(x + cx, z + cz) ?? 0, facing, ceiling(x, z));
    }
    return field;
  }

  const winter = photo.landscape === 'winter';
  const desert = photo.landscape === 'desert';
  const courtyard = photo.landscape === 'garden';
  const forest = photo.landscape === 'spruce' || winter;
  const grove = photo.landscape === 'cherry' || courtyard;
  const lake = photo.landscape === 'lake' || desert;
  const valley = photo.landscape === 'valley';
  const autumn = photo.landscape === 'autumn';
  const entrance = approach(build);
  const landing = Math.min(10, Math.max(7, Math.floor(w / 4)));
  const border = gardenBorder(build);
  const dirt = block(desert ? 'sandstone' : 'dirt');
  const grass = photo.surface !== 'native' ? block(photo.surface) : desert ? block('sand') : winter ? block('snow_block') : block('grass_block', { snowy: 'false' });
  const path = block('dirt_path');
  const coarse = block('coarse_dirt');
  const gravel = block('gravel');
  const blades = block('short_grass');
  const fern = block('fern');
  const azalea = block('flowering_azalea');
  const stone = block('andesite');
  const moss = block('mossy_cobblestone');
  const podzol = block('podzol', { snowy: 'false' });
  const cushion = block('moss_block');
  const mushroom = block('red_mushroom');
  const berries = block('sweet_berry_bush', { age: '3' });
  const petals = ['east', 'north', 'west', 'south'].map((facing, i) =>
    block('pink_petals', { facing, flower_amount: String(i + 1) }));
  const tulip = block('pink_tulip');
  const flowers = ['oxeye_daisy', 'dandelion', 'poppy', 'cornflower', 'azure_bluet'].map((id) => block(id));
  const shrub = block('flowering_azalea_leaves', { persistent: 'true', distance: '1', waterlogged: 'false' });
  const trees = ['oak', 'birch', 'spruce', 'cherry', 'dark_oak', 'jungle'].map((wood) => ({
    log: block(wood + '_log', { axis: 'y' }),
    leaves: block(wood + '_leaves', { persistent: 'true', distance: '1', waterlogged: 'false' }),
  }));
  const water = block('water', { level: '0' });
  const reeds = block('sugar_cane', { age: '0' });
  const lily = block('lily_pad');
  const sand = block('sand');
  const boards = block('spruce_planks');
  const granite = block('granite');
  const rock = block('stone');
  const tuff = block('tuff');
  const snow = block('snow_block');
  const pumpkin = block('pumpkin');
  const frost = block('snow', { layers: '2' });
  const cactus = block('cactus', { age: '0' });
  const bush = block('dead_bush');
  const paving = block('stone_bricks');
  const kerb = block('polished_andesite');
  const lamp = block('lantern', { hanging: 'false', waterlogged: 'false' });
  const debris = ['south', 'east', 'north', 'west'].map((facing, i) =>
    block('leaf_litter', { facing, segment_amount: String(i + 1) }));
  const ground = new Uint16Array(area);
  const planted = (x: number, z: number) => photo.vegetation === 100 || noise(x,z,76) < photo.vegetation / 100;
  const clearance = (x: number, z: number) => Math.max(-cx - x, x - (w - cx - 1), -cz - z, z - (d - cz - 1));
  for (let z = -north; z <= south; z++) {
    const t = z - (d - cz);
    const bend = courtyard ? entrance : forest ? entrance - .27 * t - 2.1 * Math.sin(t / 4.2) + .68 * Math.sin(t / 1.6)
      : grove ? entrance + 3.6 * Math.sin(t / 5.5) - .5 * t
      : autumn ? entrance + .37 * t + 3.8 * Math.sin(t / 5.8) - 1.4 * Math.sin(t / 2.6)
      : lake ? entrance
      : entrance + .51 * t + 2.2 * Math.sin(t / 3.8) - 1.2 * Math.sin(t / 1.95)
      + Math.max(0, w - 20) * .19 * (1 - Math.cos(t / 9)) + cz * .31 * Math.sin(t / 18);
    for (let x = -west; x <= east; x++) {
      const wx = x * cos + z * sin + photo.east + seed;
      const wz = z * cos - x * sin + photo.south;
      const edge = clearance(x, z);
      const r = noise(wx, wz);
      // Keep the join clear of paths, docks and planting. The footprint itself
      // stays empty above the base plane, even where the Schematic contains air.
      if (profile && edge <= 1) {
        const y = edge <= 0 ? 0 : profile.at(x+cx, z+cz);
        for (let k = 0; k < y; k++) put(x, k, z, dirt);
        put(x, y, z, grass);
        ground[index(x,z)] = y;
        continue;
      }
      // An inlet curls around the front corners. Keep the landing aligned with the entrance.
      if (lake && edge > (profile ? 10 : 0)) {
        const nearBank = t - (landing - 1) * .5 - 1.35 * Math.sin(wx / 4 + wz / 6) - .86 * Math.cos(wx / 8 - wz / 3)
          + Math.max(0, Math.abs(x) - w / 2) * .65;
        // When looking across the lake from behind the Build, close the far shore with hills.
        const shore = orbit || b < -.1 ? Math.min(nearBank, 57 + 4 * Math.sin(wx / 7) - z) : nearBank;
        const dx = Math.abs(x - entrance);
        if (dx <= 1 && t >= 1 && t <= landing) {
          put(x, 0, z, boards);
          continue;
        }
        if (dx === 2 && (t === landing - 4 || t === landing)) {
          put(x, 0, z, trees[2]!.log);
          put(x, 1, z, trees[2]!.log);
          continue;
        }
        if (shore > 0) {
          put(x, 0, z, water);
          const patch = Math.sin(wx * .45 + wz * .26) + Math.sin(wx * .22 - wz * .38);
          if (planted(wx,wz) && dx > 3 && ((shore < 5 && r < .12) || (patch > 1.86 && r < .38 && shore < 40))) put(x, 1, z, lily);
          continue;
        }
        if (shore > -1.55 && dx > 2) {
          put(x, 0, z, r < .32 ? gravel : sand);
          if (planted(wx,wz) && r < .34 && Math.sin(wx * .5 + wz * .25) > -.3) {
            for (let k = 1; k <= 1 + Math.floor(noise(wx, wz, 5) * 2.2); k++) put(x, k, z, reeds);
          } else if (r > .89) put(x, 1, z, stone);
          continue;
        }
      }
      const hills = 0.54 + 0.22 * Math.sin(wx / 9 + wz / 15) + 0.18 * Math.sin(wz / 7) + 0.09 * Math.cos(wx / 4 - wz / 6);
      const slope = .26 - .224 * Math.min(1, Math.max(0, (x * a + z * b) / 14));
      const rise = forest ? (hills + .25) * Math.max(0, edge - 4) : hills * Math.max(0, edge - 7);
      const ridge = valley ? mountains(x, z, wx, wz, edge, orbit ? -Math.hypot(x,z) : x * a + z * b, seed) : 0;
      const natural = Math.min(ceiling(x,z), Math.max(ridge, Math.floor(Math.min(72, rise) * slope)) * photo.relief / 100);
      const y = Math.min(height - 1, profile ? blendHeight(profile.at(x+cx,z+cz), edge, natural) : Math.round(natural));
      ground[index(x, z)] = y;
      if (valley && y > 6) {
        const snowline = 32 + Math.floor(3 * Math.sin(wx / 6 + wz / 5) + 5 * r);
        for (let k = 0; k <= y; k++) {
          const band = Math.cos(k * .63 + wx * .16 - wz * .09) + Math.sin(wx * .42 + wz * .36);
          const id = band > 1 ? stone : band < -.6 ? tuff : rock;
          put(x, k, z, k > snowline && k > y - 4 ? snow : id);
        }
        if (y < 19 && r < .54) put(x, y, z, grass);
        continue;
      }
      for (let k = 0; k < y; k++) put(x, k, z, dirt);
      put(x, y, z, grass);
      const distance = border(x + cx, z + cz);
      if (edge <= 0 && distance > 10) continue;
      const verge = Math.abs(x - bend);
      if (t < 0 && Math.abs(x - entrance) <= 2 && z >= 0) continue;
      // Paired lanterns, inset flower beds and a cross walk on the entrance axis.
      if (!profile && courtyard && t >= 0 && (verge <= 5 || Math.abs(t - 6) <= 1)) {
        if (verge <= 1 || Math.abs(t - 6) <= 1) put(x, y, z, r < .18 ? stone : paving);
        else if (verge === 2 && t % 8 === 2) {
          put(x, y + 1, z, kerb);
          put(x, y + 2, z, lamp);
        } else if (verge === 2) put(x, y, z, kerb);
        else if (planted(wx,wz)) put(x, y + 1, z, verge === 4 ? (r < .4 ? shrub : trees[0]!.leaves) : r < .7 ? tulip : flowers[0]!);
        continue;
      }
      if (desert) {
        if (!planted(wx,wz)) continue;
        if (edge > 2 && r < .019) {
          for (let k = 1; k <= 1 + Math.floor(noise(wx, wz, 8) * 3); k++) put(x, y + k, z, cactus);
        } else if (edge > 0 && r < .064) put(x, y + 1, z, bush);
        continue;
      }
      if (!profile && t >= 0 && verge < (forest ? 1 : 1.4) + noise(x, z, 3) * .85) {
        put(x, y, z, r < (valley ? .59 : forest ? .29 : .07) ? gravel : r < (forest ? .6 : .28) ? coarse : path);
        continue;
      }
      if (distance === 0 || !planted(wx,wz)) continue;
      const patch = Math.sin(wx * .71 + wz * .34) + Math.cos(wz * .73 - wx * .21) + .5 * Math.sin(wx * .39 - wz * .58);
      const garden = distance <= 3;
      const bank = Math.sin(.29 * wx + .13 * wz) + Math.cos(.34 * wz - .12 * wx) + .24 * patch;
      if (winter) {
        if (bank > 1.53 && edge > 1) {
          put(x, y + 1, z, r < .65 ? stone : rock);
          put(x, y + 2, z, frost);
        } else if (edge > 0 && patch > .3) put(x, y + 1, z, r < .09 ? fern : frost);
        continue;
      }
      if (autumn) {
        if (bank < -.83) put(x, y, z, r < .68 ? podzol : coarse);
        if (patch > 1.32 && r < .46 && (t < 0 || verge > 3)) {
          put(x, y + 1, z, r < .09 ? pumpkin : r < .26 ? trees[4]!.leaves : trees[1]!.leaves);
        } else if (r < .36 + .18 * bank || (t >= 0 && verge < 2.9)) {
          put(x, y + 1, z, debris[Math.floor(noise(wx, wz, 9) * 4)]!);
        } else if (r < .67) put(x, y + 1, z, patch > .6 ? fern : blades);
        else if (r > .95) put(x, y + 1, z, bank > 0 ? mushroom : flowers[1]!);
        continue;
      }
      if (valley || lake) {
        if (edge > 1 && bank > 1.56 && (t < 0 || verge > 3)) {
          put(x, y + 1, z, r < .36 ? moss : valley && r > .87 ? granite : stone);
          if (bank > 2) put(x, y + 2, z, r < .52 ? rock : cushion);
        } else if (r < .09 + .09 * patch) put(x, y + 1, z, bank > 0 ? flowers[3]! : flowers[0]!);
        else if (r < .55 || garden) put(x, y + 1, z, r < .25 ? fern : blades);
        continue;
      }
      if (grove) {
        // Windrows of petals wind through banks of azalea and small white flowers.
        if (bank > 1.64 && (t < 0 || verge > 3)) {
          put(x, y + 1, z, r < .31 ? azalea : r < .63 ? shrub : trees[0]!.leaves);
          if (bank > 2.05) put(x, y + 2, z, shrub);
        } else if (patch + .5 * bank > .52 && r < .81) {
          put(x, y + 1, z, petals[Math.floor(noise(wx, wz, 6) * 4)]!);
        } else if (r < .16 || (garden && r < .45)) put(x, y + 1, z, bank > 0 ? tulip : flowers[0]!);
        else if (r < .51) put(x, y + 1, z, blades);
        continue;
      }
      if (forest) {
        // Damp mossy hollows between rock shelves and patches of fallen needles.
        if (bank < -.35) put(x, y, z, r < .84 ? podzol : coarse);
        else if (patch > .62) put(x, y, z, cushion);
        if (edge > 2 && bank > 1.5 && (t < 0 || verge > 3)) {
          put(x, y + 1, z, r < .37 ? stone : moss);
          if (bank > 1.98) put(x, y + 2, z, r < .54 ? moss : cushion);
        } else if (r < .065 && bank < -.42) put(x, y + 1, z, mushroom);
        else if (patch > 1.25 && r < .36) put(x, y + 1, z, r < .15 ? berries : trees[2]!.leaves);
        else if (r < .58 + .17 * patch || garden) put(x, y + 1, z, r < .39 ? fern : blades);
        continue;
      }
      // Low outcrops fringed with azaleas break up long stretches of open meadow.
      if (t > 6 && verge > 4 && bank > 1.56) {
        const rock = bank > 1.91;
        put(x, y + 1, z, rock ? (r < .45 ? stone : moss) : (r < .38 ? azalea : trees[0]!.leaves));
        if (rock && bank > 2.06 && r < .64) put(x, y + 2, z, r < .23 ? moss : shrub);
      } else if (garden && patch + r * .9 > distance * .61) {
        put(x, y + 1, z, r < .19 ? shrub : r < .44 ? azalea : trees[0]!.leaves);
        if (distance === 1 && patch > 1.45 && r > .52) put(x, y + 2, z, r > .76 ? shrub : trees[0]!.leaves);
      } else if (r < (garden ? .36 : .085) + .11 * patch) {
        const cluster = noise(Math.floor(wx / 5), Math.floor(wz / 5), 7);
        put(x, y + 1, z, flowers[Math.floor(cluster * flowers.length)]!);
      } else if (r < .52 + .16 * patch || garden) put(x, y + 1, z, garden && r > .66 ? fern : blades);
    }
  }

  const treeRadius = orbit ? west : Math.max(RADIUS, Math.ceil(Math.max(w, d) / 2) + 24);
  function tree(worldX: number, worldZ: number, kind: number, trunk: number) {
    const x = (worldX - photo.east) * cos - (worldZ - photo.south) * sin;
    const z = (worldZ - photo.south) * cos + (worldX - photo.east) * sin;
    if (!planted(worldX,worldZ) || clearance(x, z) < (grove ? 7 : 5) || Math.abs(x) > treeRadius - 4 || Math.abs(z) > treeRadius - 4) return;
    if (x * a + z * b > .38 * Math.hypot(x, z)) return;
    const { log, leaves } = trees[desert ? 5 : kind]!;
    const base = ground[index(x, z)]!;
    if (base >= height - 4) return;
    if (lake && cells[index(x, z) + base * area] !== grass) return;
    if (valley && (base > 15 || (base > 6 && cells[index(x, z) + base * area] !== grass))) return;
    const top = Math.min(height - 3, base + trunk, ceiling(x, z, grove ? 7 : 5) - 4);
    if (orbit && top - base < (kind === 2 ? 7 : 5)) return;
    for (let y = base + 1; y <= top; y++) put(x, y, z, log);
    function crown(a: number, b: number, c: number, radius: number) {
      const n = Math.floor(radius);
      for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
        for (let k = -n; k <= n; k++) {
          if (i * i + j * j + k * k * 1.4 > radius * radius + 2 * noise(a + i, c + j, k)) continue;
          if (a + i === x && c + j === z && b + k <= top) continue;
          put(a + i, b + k, c + j, leaves);
        }
      }
    }
    if (desert) {
      put(x, top + 1, z, leaves);
      for (let i = 0; i < 8; i++) for (let k = 1; k <= 4; k++) {
        const angle = Math.PI * i / 4;
        put(x + Math.round(Math.cos(angle) * k), top + (k < 3 ? 1 : 3 - k), z + Math.round(Math.sin(angle) * k), leaves);
      }
    } else if (kind === 2) {
      // Narrow tips and tiered boughs leave gaps of sky between the branches.
      for (let k = 0; k < top - base - 3; k++) {
        const radius = Math.min(4, 1 + Math.floor(k * .28)) - (k % 3 === 1 && k > 3 ? 1 : 0);
        for (let i = -radius; i <= radius; i++) for (let j = -radius; j <= radius; j++) {
          if ((!i && !j) || Math.abs(i) + Math.abs(j) > radius + noise(x + i, z + j, k) * 1.6) continue;
          put(x + i, top - k, z + j, leaves);
        }
      }
      put(x, top + 1, z, leaves);
      put(x, top + 2, z, leaves);
    } else if (kind === 3) {
      // Broad, forked cherry crowns with dark branches visible from below.
      crown(x, top, z, 3.1);
      for (let i = 0; i < 3; i++) {
        const angle = i * Math.PI * 2 / 3 + noise(x, z, 2) * Math.PI;
        const dx = Math.cos(angle), dz = Math.sin(angle);
        const fork = top - 1 - Math.floor(noise(x, z, i) * 2);
        crown(x + Math.round(dx * 3), fork, z + Math.round(dz * 3), 3.05);
        for (let step = 1; step <= 3; step++) {
          put(x + Math.round(dx * step), fork - 3 + step, z + Math.round(dz * step), log);
        }
      }
    } else {
      crown(x, top, z, 2.7);
      for (let i = 0; i < 4; i++) {
        const a = i * Math.PI / 2 + noise(x, z, 9);
        crown(x + Math.round(2 * Math.cos(a)), top - 1 - Math.floor(noise(x, z, i) * 3), z + Math.round(2 * Math.sin(a)), 2.35);
      }
    }
  }
  // Leave the approach open for the portrait camera.
  const spacing = desert ? 11 : forest ? 6 : grove ? 9 : 7;
  for (let x = 6 - treeRadius; x <= treeRadius - 6; x += spacing) for (let z = 6 - treeRadius; z <= treeRadius - 6; z += spacing) {
    if (autumn || valley || lake) {
      const r = noise(x, z, seed + 13);
      if (r < (valley ? .44 : lake ? .27 : .14)) continue;
      const kind = autumn ? (r < .42 ? 4 : r < .73 ? 1 : 0) : valley || r > .64 ? 2 : 0;
      tree(x + Math.floor(noise(x, z, 6) * 4), z + Math.floor(noise(x, z, 5) * 4), kind,
        (kind === 2 ? 9 : 6) + Math.floor(noise(x, z, 1 + seed) * 8));
      continue;
    }
    if (grove) {
      const r = noise(x, z, seed + 15);
      if (r > .17) tree(x + Math.floor(noise(x, z, 4) * 4), z + Math.floor(noise(x, z, 7) * 4),
        r > .34 ? 3 : 0, 7 + Math.floor(noise(x, z, 1) * 7));
      continue;
    }
    if (forest) {
      if (noise(x, z, 8 + seed) < .16) continue;
      tree(x + Math.floor(noise(x, z, 6) * 4), z + Math.floor(noise(x, z, 5) * 4), 2,
        10 + Math.floor(noise(x, z, 1 + seed) * 13));
      continue;
    }
    if (Math.hypot(x, z) < 26 || noise(x, z, 8 + seed) < 0.28) continue;
    const pine = Math.hypot(x, z) > 39 + noise(x, z, 11) * 11;
    tree(x + Math.floor(noise(x, z, 6) * 4), z + Math.floor(noise(x, z, 5) * 4),
      pine ? 2 : noise(x, z, 3) > 0.7 ? 1 : 0, (pine ? 8 : 5) + Math.floor(noise(x, z, 1) * (pine ? 8 : 6)));
  }
  if (winter) {
    for (let i = 0; i < area; i++) {
      let j = i + area * (height - 1);
      while (j >= area && !cells[j]) j -= area;
      if (cells[j] === trees[2]!.leaves && j + area < cells.length) cells[j + area] = frost;
    }
  }
  if (photo.landscape === 'meadow') {
    tree(-15, 3, 0, 10);
    tree(-19, -7, 1, 12);
    tree(10, -15, 0, 11);
    tree(16, -10, 1, 9);
  }
  return field;
}
