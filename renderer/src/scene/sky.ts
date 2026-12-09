import { CanvasTexture, LinearFilter, SRGBColorSpace, type Texture } from 'three';

const ZENITH = '#78a7f0';
const HORIZON = '#c6dcf4';

/** A plain vertical sky gradient, used as the scene background (fills the view whatever the camera). */
export function createSkyTexture(): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 2;
  canvas.height = 256;
  const context = canvas.getContext('2d')!;
  const gradient = context.createLinearGradient(0, 0, 0, canvas.height);
  gradient.addColorStop(0, ZENITH);
  gradient.addColorStop(1, HORIZON);
  context.fillStyle = gradient;
  context.fillRect(0, 0, canvas.width, canvas.height);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  return texture;
}
