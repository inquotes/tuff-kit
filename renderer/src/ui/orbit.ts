import { WebGLRenderer } from 'three';
import { orbitFormats, orbitFps, type Orbit } from '../core/orbit.ts';
import type { Finish } from '../core/orbitFinish.ts';
import { orbitScene } from '../scene/orbit.ts';
import type { BuiltContent } from './content/buildContent.ts';
import { addOrbitAudio, orbitAudio } from './orbitAudio.ts';
import { drawGraphics } from './orbitGraphics.ts';

export function orbitRenderer() {
  return new WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
}

/** Render on the video timeline, independent of preview rate and GPU speed.
 * Keep only the compressed clip in memory and wait for encoder backpressure. */
export async function encodeOrbit(renderer: WebGLRenderer, content: BuiltContent, orbit: Orbit,
  signal: AbortSignal, progress: (frame: number, total: number) => void, finish?: Finish) {
  const { BufferTarget, canEncodeVideo, CanvasSource, Mp4OutputFormat, Output, Quality } = await import('mediabunny');
  const [width, height] = orbitFormats[orbit.format];
  const quality = new Quality({ bitrate: Math.round(width * height * 6) });
  if (!await canEncodeVideo('avc', { width, height, quality, frameRate: orbitFps }))
    throw Error('H.264 video encoding is unavailable on this device.');
  signal.throwIfAborted();
  renderer.setSize(width, height, false);
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
  const graphics = finish?.graphics;
  let overlay: CanvasRenderingContext2D | undefined;
  if (graphics && (graphics.brand || graphics.title || graphics.facts || graphics.cta)) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    overlay = canvas.getContext('2d', { alpha: false }) ?? undefined;
    if (!overlay) throw Error('Unable to draw orbit graphics.');
  }
  const source = new CanvasSource(overlay?.canvas ?? renderer.domElement, { codec: 'avc', quality });
  output.addVideoTrack(source, { frameRate: orbitFps });
  const audio = finish && await orbitAudio(finish, orbit.seconds);
  const addAudio = audio && await addOrbitAudio(output, audio);
  signal.throwIfAborted();
  const scene = orbitScene(renderer, content.object, content.volume.size, width / height, orbit, content.photograph);
  try {
    await output.start();
    await addAudio?.();
    const count = orbitFps * orbit.seconds;
    for (let i = 0; i < count; i++) {
      signal.throwIfAborted();
      if (renderer.getContext().isContextLost()) throw Error('Lost the graphics context during export.');
      scene.draw(i / count);
      if (overlay && graphics) {
        overlay.drawImage(renderer.domElement, 0, 0, width, height);
        drawGraphics(overlay, graphics, i / count);
      }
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
