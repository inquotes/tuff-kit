import type { Sound, Theme } from './orbitFinish.ts';

const rate = 48_000;
type Stereo = [Float32Array, Float32Array];

function seed(text: string): number {
  let n = 17;
  for (const char of text) n = Math.imul(n, 31) + char.charCodeAt(0);
  return n >>> 0;
}

export function chooseTheme(key: string, scene: string): Theme {
  const pick = seed(key);
  const scenic = (main: Theme, alternate: Theme) => pick % 3 === 0 ? alternate : main;
  switch (scene) {
    case 'grid': return 'workshop';
    case 'ocean': case 'lake': case 'glacier': return scenic('drift', 'dusk');
    case 'badlands': case 'desert': return scenic('ancient', 'dusk');
    case 'autumn': case 'winter': case 'spruce': return scenic('dusk', 'ancient');
    case 'meadow': case 'garden': case 'cherry': case 'valley': return scenic('meadow', 'dusk');
    default: return (['meadow', 'dusk', 'drift', 'ancient', 'workshop'] as const)[pick % 5]!;
  }
}

// Each bar starts with a bass and three inner voices, followed by the melody
// on an eighth-note grid. MIDI note numbers, 0 lets the previous note ring.
type Bar = [number, number, number, number, ...number[]];
type Phrase = [Bar, Bar, Bar, Bar];
const scores: Record<Theme, [Phrase, Phrase, Phrase]> = {
  meadow: [
    [
      [38, 57, 62, 66, 76, 0, 73, 74, 0, 69],
      [43, 55, 59, 62, 71, 0, 0, 69, 0, 66, 69],
      [47, 54, 59, 62, 74, 0, 0, 0, 73, 0, 69],
      [45, 52, 57, 62, 64, 0, 69, 0, 0, 71, 73],
    ], [
      [48, 55, 59, 64, 67, 0, 0, 74, 0, 71, 69],
      [43, 55, 62, 67, 0, 71, 0, 67, 0, 62],
      [40, 55, 59, 64, 64, 0, 67, 69, 0, 0, 71],
      [38, 57, 62, 66, 69, 0, 0, 0, 62, 0, 66],
    ], [
      [41, 53, 60, 64, 69, 0, 72, 0, 0, 67, 65],
      [45, 52, 60, 64, 64, 0, 0, 0, 60, 64, 67],
      [46, 53, 60, 62, 65, 0, 0, 69, 0, 0, 72],
      [48, 55, 60, 64, 0, 74, 72, 0, 0, 67],
    ],
  ],
  dusk: [
    [
      [45, 52, 59, 60, 72, 0, 0, 71, 0, 0, 64],
      [41, 53, 57, 64, 0, 0, 69, 0, 67],
      [48, 55, 60, 64, 62, 0, 0, 0, 64, 0, 67],
      [43, 55, 59, 62, 0, 69, 0, 0, 71],
    ], [
      [40, 52, 55, 62, 71, 0, 0, 0, 66, 67],
      [38, 54, 57, 62, 0, 0, 64, 0, 0, 0, 62],
      [36, 52, 55, 59, 67, 0, 0, 0, 0, 64, 62],
      [43, 50, 55, 59, 59, 0, 0, 0, 62],
    ], [
      [46, 53, 57, 62, 65, 0, 0, 60, 0, 62],
      [38, 53, 57, 60, 0, 0, 69, 0, 0, 0, 72],
      [45, 52, 55, 60, 71, 0, 69, 0, 0, 0, 64],
      [41, 53, 57, 60, 0, 67, 0, 0, 65],
    ],
  ],
  drift: [
    [
      [41, 57, 60, 64, 79, 0, 0, 76, 0, 72],
      [43, 55, 59, 62, 0, 0, 74, 0, 0, 71, 74],
      [45, 55, 60, 64, 76, 0, 0, 0, 0, 72, 69],
      [48, 55, 60, 64, 0, 67, 0, 0, 74, 0, 76],
    ], [
      [43, 54, 59, 62, 74, 0, 0, 69, 0, 0, 78],
      [38, 54, 57, 62, 0, 76, 0, 0, 73, 74],
      [40, 55, 59, 62, 71, 0, 0, 0, 67, 0, 69],
      [45, 52, 57, 62, 76, 0, 0, 0, 0, 69],
    ], [
      [39, 55, 58, 62, 70, 0, 75, 0, 0, 0, 77],
      [46, 53, 58, 62, 0, 0, 74, 0, 0, 70],
      [41, 56, 60, 63, 72, 0, 0, 67, 0, 68, 72],
      [44, 55, 60, 63, 79, 0, 0, 0, 75],
    ],
  ],
  ancient: [
    [
      [26, 45, 53, 60, 62, 0, 0, 0, 0, 69],
      [26, 45, 52, 55, 0, 64, 0, 0, 0, 62],
      [34, 46, 53, 57, 0, 0, 65, 0, 0, 0, 60],
      [36, 43, 50, 55, 55, 0, 0, 0, 0, 60],
    ], [
      [36, 43, 50, 51, 67, 0, 0, 63, 0, 0, 62],
      [32, 44, 51, 58, 0, 0, 0, 0, 60],
      [39, 46, 51, 55, 58, 0, 0, 0, 0, 63],
      [31, 43, 50, 53, 0, 0, 62, 0, 0, 55],
    ], [
      [33, 45, 52, 55, 57, 0, 0, 0, 64, 0, 67],
      [36, 43, 52, 55, 0, 0, 62, 0, 0, 0, 60],
      [29, 41, 48, 52, 64, 0, 0, 0, 0, 57],
      [33, 45, 50, 52, 0, 0, 59, 0, 0, 0, 52],
    ],
  ],
  workshop: [
    [
      [48, 55, 60, 64, 72, 0, 67, 0, 64, 67, 0, 69],
      [41, 53, 57, 60, 0, 65, 0, 69, 72, 0, 67],
      [45, 52, 57, 60, 64, 0, 60, 64, 0, 69, 0, 72],
      [43, 55, 59, 62, 71, 0, 67, 0, 62, 0, 0, 67],
    ], [
      [43, 55, 59, 62, 67, 0, 71, 74, 0, 69, 71],
      [40, 52, 55, 59, 0, 67, 0, 64, 62, 0, 59],
      [48, 55, 60, 64, 60, 64, 0, 67, 0, 72, 0, 71],
      [38, 54, 57, 62, 69, 0, 66, 0, 0, 62, 66],
    ], [
      [47, 54, 59, 62, 66, 0, 62, 0, 71, 0, 69, 66],
      [43, 55, 59, 62, 67, 0, 0, 62, 0, 59, 62],
      [38, 54, 57, 62, 69, 66, 0, 64, 0, 62, 0, 66],
      [45, 52, 57, 61, 0, 64, 69, 0, 73, 0, 0, 69],
    ],
  ],
};

// Each partial has its own decay. A sine recurrence keeps the inner loop cheap
// and wrapping its destination preserves the whole release, even on short clips.
function partial([left, right]: Stereo, start: number, hz: number, gain: number, pan: number,
  attack: number, decay: number, duration: number) {
  const angle = 2 * Math.PI * hz / rate;
  const coefficient = 2 * Math.cos(angle);
  let previous = -Math.sin(angle), current = 0;
  const fall = Math.exp(-1 / (rate * decay)), rise = Math.exp(-1 / (rate * attack));
  const count = Math.round(duration * rate), release = Math.round(count * .35);
  const l = Math.sqrt(1 - pan), r = Math.sqrt(1 + pan);
  let onset = 1, index = Math.round(start * rate) % left.length;
  for (let i = 0; i < count; i++) {
    const fade = Math.min(1, (count - i) / release);
    const value = current * gain * (1 - onset) * fade * fade * (3 - 2 * fade);
    left[index] = left[index]! + value * l;
    right[index] = right[index]! + value * r;
    if (++index === left.length) index = 0;
    const next = coefficient * current - previous;
    previous = current;
    current = next;
    gain *= fall;
    onset *= rise;
  }
}

const pitch = (note: number) => 440 * 2 ** ((note - 69) / 12);

// A felt strike excites the soundboard as well as the strings. Keep the
// short, filtered mechanical sound centered below the pitched attack.
function hammer([left, right]: Stereo, at: number, gain: number) {
  const start = Math.round(at * rate);
  let noise = start, felt = 0, body = 0;
  for (let i = 0; i < 3600; i++) {
    noise = (Math.imul(noise, 1664525) + 1013904223) >>> 0;
    felt += .19 * (noise / 2147483648 - 1 - felt);
    body += .045 * (felt - body);
    const impact = gain * (.35 * felt + body) * Math.min(1, i / 92);
    const index = (start + i) % left.length;
    left[index] = left[index]! + impact;
    right[index] = right[index]! + impact;
    gain *= .9984;
  }
}

function strike(out: Stereo, theme: Theme, at: number, note: number, level: number, pan: number) {
  const hz = pitch(note);
  const tone = (ratio: number, amplitude: number, decay: number, attack = .007, spread = 0) =>
    partial(out, at, hz * ratio, level * amplitude, pan + spread, attack, decay, decay * 5);
  if (theme === 'workshop') {
    tone(1, 1, .32, .003);
    tone(2.006, .28, .12, .002);
    tone(3.96, .17, .065, .001);
    tone(5.41, .075, .025, .001);
  } else if (theme === 'drift') {
    tone(1, .72, 1.1, .026, -.18);
    tone(1.002, .45, .83, .033, .26);
    tone(2.01, .21, .63, .015);
    tone(3.015, .1, .37, .012);
    tone(4.77, .09, .23);
  } else {
    // Soft hammer, two slightly mistuned strings and progressively stretched overtones.
    hammer(out, at, level * (theme === 'meadow' ? .56 : .32));
    const ring = (theme === 'meadow' ? .76 : 1.12) * (330 / hz) ** .32;
    tone(1, .66, ring, .004);
    tone(1.0016, .33, ring * .84, .009, .14);
    tone(2.001, .46, ring * .48, .003);
    tone(3.005, .24, ring * .22, .002);
    tone(4.012, .15, .11, .002);
    tone(5.021, .095, .07, .002);
    tone(6.04, .065, .045, .001);
    tone(7.067, .038, .026, .001);
    tone(8.1, .024, .018, .001);
  }
}

function play(out: Stereo, theme: Theme, variation: number, seconds: number) {
  const score = scores[theme][variation - 1]!;
  const wood = theme === 'workshop', deep = theme === 'ancient';
  const bars = Math.max(1, Math.round(seconds / (wood ? 2.8 : deep ? 4 : 3.6)));
  const span = seconds / bars, step = span / 8;
  for (let b = 0; b < bars; b++) {
    const at = b * span, bar = score[b % 4]!;
    const [bass, low, mid, high, ...melody] = bar;
    const pad = (note: number, level: number, pan: number) => {
      const hz = pitch(note);
      const swell = (ratio: number, gain: number, side: number) =>
        partial(out, at, hz * ratio, level * gain, side, wood ? .035 : span * .112, span * .97, span * 1.36);
      swell(.998, .6, pan - .29);
      swell(1.002, .54, pan + .29);
      swell(2, theme === 'dusk' || deep ? .42 : .22, pan);
      if (deep || theme === 'dusk') swell(3, .13, -pan);
    };
    pad(bass, deep ? .79 : .65, 0);
    [low, mid, high].forEach((note, i) => {
      const pan = (i - 1) * .38;
      pad(note, wood ? .15 : deep ? .42 : .31, pan);
      if (wood || theme === 'meadow') {
        const tick = wood ? [0, 3, 5][i]! : i;
        strike(out, theme, at + tick * step + .018, note, wood ? .53 : .39, pan);
      }
    });
    // A quieter answering voice on the repeat, between the lead's attacks.
    if (b >= 4) strike(out, theme, at + step * 4.5, high + 12, .32, -.48);
    melody.forEach((note, i) => {
      if (!note) return;
      const delay = i % 2 ? step * (wood ? .13 : .045) : 0;
      const level = (i === 0 ? .93 : i % 2 ? .71 : .85) * (deep ? .75 : 1);
      strike(out, theme, at + step * i + delay, note, level, (note - 64) * .022);
    });
  }
}

// Parallel, damped room reflections. Prime the delay lines with the end of
// the clip so the first attack is already sitting in the same acoustic space.
function room(out: Stereo, theme: Theme) {
  const wet = theme === 'ancient' ? .24 : theme === 'workshop' ? .09 : .16;
  out.forEach((channel, side) => {
    const dry = channel.slice();
    for (const delay of (side ? [2027, 3251, 4801, 6841] : [2381, 3671, 5147, 6311])) {
      const line = new Float32Array(delay);
      let filtered = 0, k = 0;
      for (let i = -delay * 15; i < dry.length; i++) {
        filtered += .32 * (line[k]! - filtered);
        line[k] = dry[i < 0 ? i + dry.length : i]! + .61 * filtered;
        if (++k === delay) k = 0;
        if (i >= 0) channel[i] = channel[i]! + wet * filtered;
      }
    }
  });
}

function ambience(out: Stereo, key: string, scene: string, seconds: number) {
  const water = scene === 'ocean' || scene === 'lake';
  const leaves = ['meadow', 'spruce', 'valley', 'autumn', 'cherry', 'garden'].includes(scene);
  const indoor = scene === 'grid' || scene === 'studio' || scene === 'solid';
  const cutoff = water ? .22 : leaves ? .12 : indoor ? .025 : .055;
  const waves = Math.max(1, Math.round(seconds / (water ? 5 : 3)));
  out.forEach((channel, side) => {
    let state = seed(key + scene + side);
    for (let i = 0; i < channel.length; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      channel[i] = state / 2147483648 - 1;
    }
    let air = 0, wind = 0, rumble = 0;
    for (let i = -4096; i < channel.length; i++) {
      air += cutoff * (channel[i < 0 ? i + channel.length : i]! - air);
      wind += .017 * (air - wind);
      rumble += .006 * (wind - rumble);
      if (i < 0) continue;
      const phase = 2 * Math.PI * i / channel.length;
      const swell = .5 + .5 * Math.sin(phase * waves + side * .43 + Math.sin(phase));
      channel[i] = ((wind - rumble) + (air - wind) * (leaves ? .27 : .16)) *
        (indoor ? .9 + .1 * swell : .35 + .65 * swell);
    }
  });
}

function normalize(out: Stereo, rms: number, ceiling: number, volume: number) {
  // Different room resonances can pull a short phrase to one side. Match
  // average channel levels, then apply a shared peak limit to the whole loop.
  let peak = 0;
  const gains = out.map(channel => {
    let power = 0, maximum = 0;
    for (let i = 0; i < channel.length; i++) {
      const sample = channel[i]!;
      power += sample * sample;
      maximum = Math.max(maximum, Math.abs(sample));
    }
    const gain = power ? rms / Math.sqrt(power / channel.length) : 0;
    peak = Math.max(peak, maximum * gain);
    return gain;
  });
  const limit = peak > ceiling ? ceiling / peak : 1;
  out.forEach((channel, side) => {
    const scale = volume * gains[side]! * limit;
    for (let i = 0; i < channel.length; i++) channel[i] = channel[i]! * scale;
  });
}

/** Stereo PCM at 48 kHz. The exporter adds any custom WAV separately. */
export function renderMusic(sound: Sound, seconds: number, key: string, scene: string): Stereo {
  const length = Math.round(seconds * rate);
  const stereo = (): Stereo => [new Float32Array(length), new Float32Array(length)];
  const out = stereo();
  const theme = sound.music === 'auto' ? chooseTheme(key, scene) : sound.music;
  if (theme !== 'off' && theme !== 'custom' && sound.volume > 0) {
    play(out, theme, sound.variation, seconds);
    room(out, theme);
    normalize(out, .125, .79, sound.volume);
  }
  if (sound.ambience > 0) {
    const bed = stereo();
    ambience(bed, key, scene, seconds);
    normalize(bed, .026, .17, sound.ambience);
    out.forEach((channel, side) => {
      const layer = bed[side]!;
      for (let i = 0; i < length; i++) channel[i] = channel[i]! + layer[i]!;
    });
  }
  return out;
}
