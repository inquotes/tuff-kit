import type { Graphics } from '../core/orbitFinish.ts';

function fade(seconds: number) {
  const x = Math.max(0, Math.min(1, seconds / .75));
  return x * x * (3 - 2 * x);
}

// Keep a readable type size. Balance long captions across two lines before
// shortening them, and never break a combining character or emoji sequence.
function fit(ctx: CanvasRenderingContext2D, text: string, size: number, width: number, brand: boolean) {
  const font = (px: number) => { ctx.font = `700 ${px}px system-ui, sans-serif`; };
  const measure = (s: string) => ctx.measureText(s).width;
  font(size);
  const full = measure(text);
  let lines = [text];
  if (!brand && full > width * 1.15) {
    const words = text.split(' ');
    let best = full;
    // As the first line grows, the second shrinks. Search near their crossover.
    let low = 1, high = words.length - 1;
    while (low <= high) {
      const i = Math.floor((low + high) / 2);
      const a = words.slice(0, i).join(' '), b = words.slice(i).join(' ');
      const first = measure(a), second = measure(b);
      const longest = Math.max(first, second);
      if (longest < best) {
        lines = [a, b];
        best = longest;
      }
      if (first < second) low = i + 1;
      else high = i - 1;
    }
  }
  const widest = Math.max(...lines.map(measure));
  // Allow a little slack for font hinting at the fitted size.
  if (widest > width) size *= Math.max(brand ? .75 : .65, .99 * width / widest);
  font(size);
  function take(line: string, suffix: string) {
    let prefix = '';
    for (const { segment } of new Intl.Segmenter().segment(line)) {
      if (measure(prefix + segment + suffix) > width) break;
      prefix += segment;
    }
    return prefix;
  }
  // If even the balanced first line overflows, keep the beginning intact
  // and let only the final line trail off. Also handles unspaced titles.
  if (!brand && measure(lines[0]!) > width) {
    const prefix = take(text, '');
    const space = text.lastIndexOf(' ', prefix.length);
    const end = space > 0 ? space : prefix.length;
    lines = [text.slice(0, end), text.slice(end).trimStart()];
  }
  const last = lines.at(-1)!;
  if (measure(last) > width) lines[lines.length - 1] = take(last, '…').trimEnd() + '…';
  return { lines, size, width: Math.max(...lines.map(measure)) };
}

function block(ctx: CanvasRenderingContext2D, x: number, y: number, size: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 16, size / 16);
  ctx.fillStyle = '#bdd88b';
  ctx.fill(new Path2D('M0 4L8 0L16 4V12L8 16L0 12Z'));
  ctx.fillStyle = '#e6f8bd';
  ctx.fill(new Path2D('M0 4L8 0L16 4L8 8Z'));
  ctx.fillStyle = '#86ac62';
  ctx.fill(new Path2D('M8 8L16 4V12L8 16Z'));
  ctx.restore();
}

/** Draw in output pixels on either a transparent preview or the rendered frame. */
export function drawGraphics(ctx: CanvasRenderingContext2D, graphics: Graphics, turn: number, guides = false): void {
  const { width, height } = ctx.canvas;
  const unit = Math.min(width, height) / 1080;
  const portrait = height > width;
  // Pinterest's organic portrait controls leave an asymmetric safe area.
  const left = portrait ? width * 65 / 1080 : width * .05;
  const top = portrait ? height * 270 / 1920 : height * .05;
  const right = width - (portrait ? width * 195 / 1080 : left);
  const bottom = height - (portrait ? height * 790 / 1920 : top);
  const align = { left: 0, center: .5, right: 1 }[graphics.position];
  const inset = portrait ? 0 : 12 * unit;
  const available = right - left - 2 * inset;
  const alpha = ctx.globalAlpha;
  let y = top + inset;

  function label(value: string, pixels: number, visibility: number, kind: 'brand' | 'caption' | 'cta') {
    const text = value.trim().replace(/\s+/g, ' ');
    if (!text || visibility <= 0 || graphics.opacity <= 0) return;
    ctx.globalAlpha = alpha * graphics.opacity * visibility;
    const brand = kind === 'brand';
    const scale = unit * (brand ? graphics.size : 1) * (portrait ? 1 : .85);
    const padding = (brand ? 18 : 22) * scale;
    const icon = brand ? 52 * scale : 0;
    const copy = fit(ctx, text, pixels * scale, available - 2 * padding - icon, brand);
    const w = copy.width + 2 * padding + icon;
    const x = left + inset + (available - w) * align;
    const leading = copy.size * 1.12;
    const h = leading * copy.lines.length + 20 * scale;
    const plate = new Path2D();
    plate.roundRect(x, y, w, h, 10 * scale);
    ctx.fillStyle = brand ? '#182619' : kind === 'cta' ? '#dff5b1' : '#fafbee';
    ctx.fill(plate);
    if (brand) block(ctx, x + padding, y + (h - 38 * scale) / 2, 38 * scale);
    ctx.fillStyle = brand ? '#fafbee' : '#172213';
    const ascent = ctx.measureText(copy.lines[0]!).actualBoundingBoxAscent;
    const descent = ctx.measureText(copy.lines.at(-1)!).actualBoundingBoxDescent;
    const baseline = (ascent - descent) / 2;
    copy.lines.forEach((line, i) => {
      ctx.fillText(line, x + padding + icon + (copy.width - ctx.measureText(line).width) * align,
        y + 10 * scale + (i + .5) * leading + baseline);
    });
    y += h + 10 * scale;
  }

  ctx.save();
  try {
    ctx.resetTransform();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    if (guides) {
      ctx.lineWidth = 4 * unit;
      ctx.strokeStyle = 'rgba(0, 0, 0, .55)';
      ctx.strokeRect(left, top, right - left, bottom - top);
      ctx.setLineDash([16 * unit, 10 * unit]);
      ctx.strokeStyle = '#fff';
      ctx.strokeRect(left, top, right - left, bottom - top);
    }
    // Scale the 15-second cue sheet with the turn, leaving both sides of the loop clean.
    const time = turn * 15;
    const visible = fade(time - 1) * fade(14.25 - time);
    label(graphics.brand, 38, visible, 'brand');
    label(graphics.title, 66, visible * fade(4 - time), 'caption');
    label(graphics.facts, 46, fade(time - 4) * fade(10.5 - time), 'caption');
    label(graphics.cta, 48, fade(time - 10.5) * visible, 'cta');
  } finally {
    ctx.restore();
  }
}
