import { describe, expect, it } from 'vitest';
import { previewSize } from './saveImage.ts';

describe('previewSize', () => {
  it('keeps the image shape inside the preview box', () => {
    expect(previewSize(1000, 1500, { width: 300, height: 190 })).toEqual({ width: 127, height: 190 });
    expect(previewSize(1920, 1080, { width: 300, height: 190 })).toEqual({ width: 300, height: 169 });
    expect(previewSize(1, 1, { width: 300, height: 190 })).toEqual({ width: 190, height: 190 });
  });
});
