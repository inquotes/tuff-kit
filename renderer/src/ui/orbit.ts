import { WebGLRenderer } from 'three';
import { orbitFormats, orbitFps, type Orbit } from '../core/orbit.ts';
import { orbitScene } from '../scene/orbit.ts';
import type { BuiltContent } from './content/buildContent.ts';

export function orbitRenderer() {
  return new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
}

/** Render on the video timeline, independent of preview rate and GPU speed.
 * Keep only the compressed clip in memory and wait for encoder backpressure. */
export async function encodeOrbit(renderer: WebGLRenderer, content: BuiltContent, orbit: Orbit,
  signal: AbortSignal, progress: (frame: number, total: number) => void) {
  const { BufferTarget, canEncodeVideo, CanvasSource, Mp4OutputFormat, Output, Quality } = await import('mediabunny');
  const [width, height] = orbitFormats[orbit.format];
  const quality = new Quality({ bitrate: Math.round(width * height * 6) });
  if (!await canEncodeVideo('avc', { width, height, quality, frameRate: orbitFps }))
    throw Error('H.264 video encoding is unavailable on this device.');
  signal.throwIfAborted();
  renderer.setSize(width, height, false);
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
  const source = new CanvasSource(renderer.domElement, { codec: 'avc', quality });
  output.addVideoTrack(source, { frameRate: orbitFps });
  const scene = orbitScene(renderer, content.object, content.volume.size, width / height, orbit, content.photograph);
  try {
    await output.start();
    const count = orbitFps * orbit.seconds;
    for (let i = 0; i < count; i++) {
      signal.throwIfAborted();
      if (renderer.getContext().isContextLost()) throw Error('Lost the graphics context during export.');
      scene.draw(i / count);
      await source.add(i / orbitFps, 1 / orbitFps);
      if (i % 6 === 0 || i + 1 === count) {
        progress(i + 1, count);
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
    await output.finalize();
    return new Uint8Array(output.target.buffer!);
  } catch (e) {
    await output.cancel().catch(() => {});
    throw e;
  } finally {
    scene.dispose();
  }
}
