import { BufferSource, BufferTarget, Input, MP4, Mp4OutputFormat, Output } from 'mediabunny';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { finishPreset, type Finish, type Sound } from '../core/orbitFinish.ts';
import { addOrbitAudio, orbitAudio } from './orbitAudio.ts';

function finish(sound: Partial<Sound>): Finish {
  const preset = finishPreset('clean');
  return { ...preset, key: 'cottage', scene: 'lake', sound: { ...preset.sound, ...sound } };
}

// Web Audio is absent in Node. Keep the real mixer, AAC worker and MP4 muxer.
function webAudio(...tracks: Float32Array[]) {
  vi.stubGlobal('AudioBuffer', class {
    readonly channels: Float32Array[];
    readonly sampleRate = 48_000;
    readonly numberOfChannels = 2;
    readonly length: number;
    constructor(options: AudioBufferOptions) {
      this.length = options.length;
      this.channels = [new Float32Array(this.length), new Float32Array(this.length)];
    }
    get duration() { return this.length / this.sampleRate; }
    getChannelData(index: number) { return this.channels[index]!; }
    copyFromChannel(dest: Float32Array, index: number, start: number) {
      dest.set(this.getChannelData(index).subarray(start, start + dest.length));
    }
  });
  vi.stubGlobal('OfflineAudioContext', class {
    async decodeAudioData(bytes: ArrayBuffer) {
      structuredClone(bytes, { transfer: [bytes] });
      return { numberOfChannels: tracks.length, getChannelData: (i: number) => tracks[i] };
    }
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('orbit audio', () => {
  it('leaves clean and muted exports silent without requiring Web Audio', async () => {
    expect(await orbitAudio(finish({}), 3)).toBeUndefined();
    expect(await orbitAudio(finish({ music: 'custom', volume: 0 }), 3)).toBeUndefined();
  });

  it('reports a missing or invalid custom track', async () => {
    await expect(orbitAudio(finish({ music: 'custom' }), 3)).rejects.toThrow('WAV');
    await expect(orbitAudio(finish({ music: 'custom', wav: new Uint8Array(64) }), 3)).rejects.toThrow('WAV');
  });

  it('loops mono at its original tempo, fades the cut and preserves the file for the next Build', async () => {
    webAudio(new Float32Array(24_000).fill(.5));
    const wav = new TextEncoder().encode('RIFF1234WAVE');
    const buffer = (await orbitAudio(finish({ music: 'custom', volume: .5, wav }), 3))!;
    expect(wav.byteLength).toBe(12);
    expect(buffer.duration).toBe(3);
    for (const c of [0, 1]) {
      const samples = buffer.getChannelData(c);
      expect(samples[1000]).toBe(.25);
      expect(samples[24_000]).toBe(0);
      expect(samples[25_000]).toBe(.25);
      expect(samples.at(-1)).toBe(0);
    }
  });

  it('trims long stereo tracks and attenuates both channels together', async () => {
    webAudio(new Float32Array(192_000).fill(1), new Float32Array(192_000).fill(-.5));
    const wav = new TextEncoder().encode('RIFF1234WAVE');
    const buffer = (await orbitAudio(finish({ music: 'custom', volume: 1, wav }), 3))!;
    expect(buffer.length).toBe(144_000);
    expect(buffer.getChannelData(0)[1000]).toBeCloseTo(.98);
    expect(buffer.getChannelData(1)[1000]).toBeCloseTo(-.49);
    expect(buffer.getChannelData(1).at(-1)).toBe(0);
  });

  it('writes ambience alone as stereo AAC without a native encoder', async () => {
    webAudio();
    vi.stubGlobal('AudioEncoder', undefined);
    const buffer = (await orbitAudio(finish({ ambience: .6 }), 3))!;
    expect(buffer.getChannelData(0).some(x => x !== 0)).toBe(true);
    const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
    const add = await addOrbitAudio(output, buffer);
    await output.start();
    await add();
    await output.finalize();
    const input = new Input({ source: new BufferSource(output.target.buffer!), formats: [MP4] });
    const track = (await input.getPrimaryAudioTrack())!;
    expect(await track.getCodec()).toBe('aac');
    expect(await track.getNumberOfChannels()).toBe(2);
    expect(await track.getSampleRate()).toBe(48_000);
    expect(Math.abs(await track.computeDuration() - 3)).toBeLessThan(1024 / 48_000);
    input.dispose();
  });

  it('reports an unsupported audio configuration before starting the output', async () => {
    const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
    const buffer = { numberOfChannels: 2, sampleRate: 12_345 } as AudioBuffer;
    await expect(addOrbitAudio(output, buffer)).rejects.toThrow('AAC audio encoding is unavailable');
  });
});
