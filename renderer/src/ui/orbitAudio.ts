import type { Output } from 'mediabunny';
import { maxWavBytes, type Finish } from '../core/orbitFinish.ts';
import { renderMusic } from '../core/orbitMusic.ts';

const sampleRate = 48_000;

async function decodeWav(bytes?: Uint8Array) {
  if (!bytes?.length) throw Error('Choose a WAV file for custom music.');
  if (bytes.length > maxWavBytes) throw Error('Choose a WAV file up to 32 MiB.');
  const header = new TextDecoder().decode(bytes.subarray(0, 12));
  if (!header.startsWith('RIFF') || !header.endsWith('WAVE')) throw Error('Choose a valid WAV file.');
  // Web Audio resamples to the context rate and detaches the input. Keep the original for batch exports.
  const context = new OfflineAudioContext(2, 1, sampleRate);
  const wav = await context.decodeAudioData(new Uint8Array(bytes).buffer).catch(() => {
    throw Error('Could not decode the WAV file. Try a PCM WAV.');
  });
  if (wav.numberOfChannels > 2) throw Error('Choose a mono or stereo WAV file.');
  return wav;
}

/** Preview and export use the same sample-accurate mix for one camera turn. */
export async function orbitAudio({ sound, key, scene }: Finish, seconds: number): Promise<AudioBuffer | undefined> {
  const music = sound.music !== 'off' && sound.volume > 0;
  if (!music && !sound.ambience) return;
  const wav = music && sound.music === 'custom' ? await decodeWav(sound.wav) : undefined;
  const channels = renderMusic(sound, seconds, key, scene);
  const length = channels[0].length;
  const buffer = new AudioBuffer({ length, numberOfChannels: 2, sampleRate });
  let peak = 0;
  for (const [index, samples] of channels.entries()) {
    const out = buffer.getChannelData(index);
    if (!wav) {
      out.set(samples);
      continue;
    }
    const track = wav.getChannelData(wav.numberOfChannels === 1 ? 0 : index);
    // Loop short tracks at their original tempo. De-click joins and fade out at the video cut.
    const ramp = Math.min(sampleRate * .005, track.length / 4);
    for (let i = 0; i < length; i++) {
      const j = i % track.length;
      const gain = Math.min(1, j / ramp, (track.length - 1 - j) / ramp, (length - 1 - i) / (sampleRate * .2));
      out[i] = samples[i]! + track[j]! * sound.volume * gain;
      peak = Math.max(peak, Math.abs(out[i]!));
    }
  }
  // Keep the stereo balance when the custom track and ambience peak together.
  if (peak > .98) {
    for (let c = 0; c < 2; c++) {
      const out = buffer.getChannelData(c);
      for (let i = 0; i < length; i++) out[i] = out[i]! * (.98 / peak);
    }
  }
  return buffer;
}

/** Register before output.start(), then run the returned writer once after start. */
export async function addOrbitAudio(output: Output, buffer: AudioBuffer): Promise<() => Promise<void>> {
  const { AudioBufferSource, canEncodeAudio, Quality } = await import('mediabunny');
  const quality = new Quality({ bitrate: 192_000 });
  const config = { sampleRate: buffer.sampleRate, numberOfChannels: buffer.numberOfChannels, quality };
  if (!await canEncodeAudio('aac', config)) {
    const { registerAacEncoder } = await import('@mediabunny/aac-encoder');
    // Use a local worker under the renderer's self-only content security policy.
    const worker = new URL('../../node_modules/@mediabunny/aac-encoder/dist/bundles/mediabunny-aac-encoder.worker.js', import.meta.url);
    Reflect.set(globalThis, Symbol.for('@mediabunny/aac-encoder:workerUrl'), worker);
    registerAacEncoder();
    if (!await canEncodeAudio('aac', config)) throw Error('AAC audio encoding is unavailable on this device.');
  }
  const source = new AudioBufferSource({ codec: 'aac', quality });
  output.addAudioTrack(source);
  return async () => {
    await source.add(buffer);
    source.close();
  };
}
