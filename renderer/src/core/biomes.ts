import type { Photo } from './photo.ts';
import { blendHeight, smooth } from './ground.ts';

function hash(x: number, z: number, seed = 0) {
  let a = Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(seed, 936911);
  a = Math.imul(a ^ (a >>> 13), 1274126177);
  return ((a ^ (a >>> 16)) >>> 0) / 4294967296;
}

function noise(x: number, z: number, scale: number, seed = 0) {
  const a = Math.floor(x / scale), b = Math.floor(z / scale);
  const u = smooth(x / scale - a), v = smooth(z / scale - b);
  return (1 - v) * ((1 - u) * hash(a,b,seed) + u * hash(a+1,b,seed))
    + v * ((1 - u) * hash(a,b+1,seed) + u * hash(a+1,b+1,seed));
}

/** Bare landscapes have no entrance path, garden or tree pass. Keep the
 * foreground low and grow detail away from the protected clearing. */
export function openTerrain(photo: Photo, height: number,
  block: (name: string, properties?: Record<string,string>) => number,
  put: (x: number, y: number, z: number, id: number) => void) {
  const glacier = photo.landscape === 'glacier', mesa = photo.landscape === 'badlands';
  const snow = block('snow_block'), ice = block('packed_ice'), blue = block('blue_ice');
  const rock = block('stone'), slate = block('andesite'), sand = block('sand'), gravel = block('gravel'), moss = block('moss_block');
  const red = block('red_sand'), base = block('red_sandstone'), bush = block('dead_bush');
  const cactus = block('cactus', { age: '0' }), clay = block('terracotta');
  const reefs = ['brain','fire','horn','bubble','tube'].map(kind => ({
    coral: block(kind + '_coral_block'), fan: block(kind + '_coral_fan'),
  }));
  const bands = ['brown','orange','orange','yellow','brown','orange','red','white','orange','orange',
    'orange','brown','orange','yellow','orange','red','orange','white'].map(n => block(n + '_terracotta'));
  const cover = photo.surface === 'native' ? undefined : block(photo.surface);
  const relief = photo.relief / 100;
  return (x: number, z: number, px: number, pz: number, dist: number, rim: number, facing: number, ceiling = Infinity) => {
    const r = hash(px,pz,9), n = noise(px,pz,20,8), f = noise(px,pz,6,13), k = noise(px,pz,3,19);
    const behind = smooth((.45 - facing) * 1.55), far = smooth((dist - 6) / 19);
    const variation = .65*n + .25*f + .1*k;
    let rise = 0, surface: number;
    if (glacier) {
      const basin = smooth((variation - .35) * 3.4);
      const skyline = smooth((dist - 12) / 30) * behind;
      const ridge = Math.pow(Math.max(0, 1 - Math.abs(noise(px,pz,13,11) - .5) * 2), 3);
      rise = smooth(dist / 6) * basin * (1.1 + far * 3.3) + skyline * (4 + n*19 + ridge*10 + f*4);
      if (dist > 14 && variation > .52 && behind > .28) {
        const peak = Math.max(0, 1 - Math.hypot(px % 9, pz % 9) / 3);
        rise += Math.floor(14 * peak**1.4 * hash(Math.trunc(px / 9), Math.trunc(pz / 9)));
      }
      surface = variation < .5 ? (k < .36 ? blue : ice) : snow;
    } else if (mesa) {
      const bench = smooth((.66*n + .34*f - .43) * 7);
      rise = 1.5 + 4.8 * variation + far * behind * (bench * (10 + 11*n) + 3*f);
      surface = f > .74 ? base : k > .8 ? clay : red;
    } else {
      const reef = smooth((variation - .39) * 4);
      rise = smooth(dist / 9) * (1 + reef * (1.5 + 5*behind) + 1.2*k);
      surface = variation > .57 ? (k > .59 ? moss : slate) : f < .27 ? gravel : sand;
    }
    rise = dist === 0 ? 0 : blendHeight(rim, dist, rise * relief, 7 + 8*k);
    if (mesa && dist > 1 && rim < 4) {
      rise = Math.min(rise, rim + Math.max(0, Math.floor((dist + f*8 + n*9 - 11) * .2)));
      if (dist >= 2 && relief > 0) rise = Math.max(1, rise + Math.round((k - .5) * 1.6 * smooth((dist - 1) / 4) * relief));
    }
    rise = Math.min(height - 1, Math.max(rim, ceiling), rise);
    for (let y = 0; y < rise; y++) {
      let material: number;
      if (glacier) material = rise < 7 || f > .4 ? (y < rise - 2 && k < .53 ? blue : ice) : y > rise - 3 ? snow : rock;
      else if (mesa) material = y === rise - 1 && r < .34 ? base : bands[y % bands.length]!;
      else material = y === rise - 1 ? gravel : rock;
      put(x, y, z, material);
    }
    put(x, rise, z, cover ?? surface);
    if (dist <= 2 || hash(px,pz,47) >= photo.vegetation / 100) return;
    if (mesa && surface === red && rise < 12) {
      if (r < .024) put(x, rise + 1, z, bush);
      if (dist > 6 && r > .9985) for (let j = 1; j <= 3; j++) put(x, rise + j, z, cactus);
    }
    if (photo.landscape === 'ocean' && dist > 3 && f > .39 && variation > .5 && dist < 56 && rise < 10 && !(facing > .9 && dist < 18)) {
      const { coral, fan } = reefs[Math.floor(4.99 * noise(px,pz,5,31))]!;
      if (noise(px,pz,4,28) > .56 && k > .27) {
        const len = 1 + Math.floor(smooth((f - .55) * 2.5) * 2.2 * behind);
        for (let y = 1; y <= len; y++) put(x, rise + y, z, coral);
        if (r < .65) put(x, rise + len + 1, z, fan);
      } else if (r < .29) put(x, rise + 1, z, fan);
    }
  };
}
