import type { Photo } from '../../core/photo.ts';
import { h } from '../dom.ts';

// Small pixel illustrations keep the picker instant without meshing extra landscapes.
export function landscapeIcon(place: Photo['landscape']) {
  const canvas = h('canvas', { width: '48', height: '28', 'aria-hidden': 'true' });
  const ctx = canvas.getContext('2d')!;
  const rect = (color: string, x: number, y: number, w: number, height: number) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, height);
  };
  const snow = place === 'winter', sand = place === 'desert', autumn = place === 'autumn';
  const grass = snow ? '#d4e6f6' : sand ? '#edbe78' : autumn ? '#b48c40' : '#7caa57';
  const turf = snow ? '#a1bed7' : sand ? '#d89c59' : autumn ? '#91642f' : '#558145';
  rect(sand || autumn ? '#f4ba82' : snow ? '#a4bad6' : '#86c6e4', 0, 0, 48, 20);
  rect('#fff5ce', 31, 4, 5, 5);
  rect('#fffae9b0', 4, 6, 13, 2);
  rect('#fffae9b0', 8, 5, 6, 1);
  rect('#fffae9b0', 37, 10, 11, 2);
  for (let i = 0; i < 6; i++) {
    const y = [13, 15, 17, 16, 14, 12][i]!;
    rect(sand ? '#c48054' : snow ? '#738ca9' : '#538684', i * 8, y, 8, 8);
  }
  rect(grass, 0, 18, 48, 10);
  rect(turf, 0, 21, 15, 7);
  rect(turf, 34, 19, 14, 9);
  const pine = (x: number, y: number) => {
    rect('#493d38', x, y - 5, 2, 6);
    for (let i = 3; i >= 0; i--) {
      rect('#1c4c44', x - i - 1, y - 16 + 3*i, 4 + 2*i, 4);
      rect(snow ? '#f2faff' : '#39806a', x - i, y - 17 + 3*i, 2 + 2*i, 3);
    }
  };
  const tree = (x: number, y: number, leaf: string, shade: string) => {
    rect('#67452f', x, y - 9, 3, 10);
    rect(shade, x - 6, y - 12, 15, 7);
    rect(leaf, x - 6, y - 12, 12, 5);
    rect(leaf, x - 4, y - 15, 11, 4);
    rect('#ffffff38', x - 4, y - 15, 7, 2);
  };
  if (place === 'ocean') {
    rect('#399ed3', 0, 8, 48, 20);
    rect('#175a87', 0, 17, 48, 11);
    for (const x of [3, 18, 33]) {
      rect('#93edff', x, 9 + x % 4, 9, 1);
      rect('#478a8d', x, 24 - x % 3, 12, 5);
      rect(x === 18 ? '#c678f2' : '#ee8981', x + 4, 20, 3, 5);
      rect('#ffcc79', x + 3, 22, 6, 2);
    }
    return canvas;
  }
  if (place === 'badlands' || place === 'glacier') {
    const cold = place === 'glacier';
    rect(cold ? '#a7cfef' : '#f5b477', 0, 0, 48, 28);
    for (const x of [4, 17, 29, 40]) for (let i = 0; i < 8; i++) {
      const r = cold ? 1 + i : 5 + Math.floor(i / 2);
      const y = 3 + x % 7 + i * 2;
      rect(cold ? (i < 3 ? '#f6fcff' : '#76a8dd') : (i % 3 ? '#ac5031' : '#e78d47'), x-r, y, 2*r, 2);
    }
    rect(cold ? '#e4f5ff' : '#dd7634', 0, 20, 48, 8);
    rect(cold ? '#83c8ed' : '#a74b27', 9, 23, 23, 2);
    return canvas;
  }
  if (place === 'valley') {
    for (const x of [11, 39]) for (let i = 0; i < 8; i++) {
      rect(i < 3 ? '#eff7fa' : '#737c8b', x - 2*i, 2 + i*2, 4 + 4*i, 2);
      if (i > 1) rect('#535f71', x + 3, 2 + i*2, 1 + 2*i, 2);
    }
    pine(3, 25); pine(43, 23);
  } else if (snow || place === 'spruce') {
    for (const x of [3, 10, 18, 34, 44]) pine(x, x === 10 || x === 44 ? 24 : 19);
  } else if (sand) {
    rect('#855236', 9, 9, 2, 13);
    rect('#317c53', 2, 8, 17, 3);
    rect('#4f9a55', 6, 6, 8, 3);
    rect('#317c53', 2, 10, 3, 3);
    rect('#317c53', 16, 10, 3, 3);
  } else {
    const pink = place === 'cherry' || place === 'garden';
    tree(7, 21, pink ? '#f9b4cd' : autumn ? '#f19c3e' : '#77ad47', pink ? '#bf759a' : autumn ? '#a84529' : '#346339');
    if (pink || autumn) tree(39, 22, pink ? '#ffa9c6' : '#dc5f28', pink ? '#c57198' : '#973d30');
    else pine(43, 19);
  }
  if (place === 'lake' || sand) {
    rect('#388dac', 15, 18, 23, 10);
    rect('#388dac', sand ? 7 : 0, 22, sand ? 34 : 48, 6);
    rect('#82d2da', 23, 20, 9, 1);
    rect('#82d2da', 15, 24, 8, 1);
    if (!sand) rect('#9e6842', 0, 23, 13, 3);
  } else if (place === 'garden') {
    for (const x of [13, 32]) {
      rect('#4a3836', x, 14, 2, 10);
      rect('#653a31', x - 2, 12, 6, 6);
      rect('#ffca66', x - 1, 13, 4, 4);
    }
    rect('#cbb994', 21, 18, 6, 4);
    rect('#cbb994', 18, 22, 12, 6);
  } else {
    for (let i = 0; i < 13; i++) rect(place === 'meadow' ? ['#fff0ae', '#ff8577', '#ffffff'][i % 3]! :
      place === 'cherry' ? '#ffbfd7' : grass, (i * 17) % 47, 20 + (i * 3) % 8, 2, 1);
  }
  return canvas;
}
