import { describe, expect, it } from 'vitest';
import { MISSING_TEXTURE } from '../../core/models/index.ts';
import { missingTextures } from './report.ts';

describe('missingTextures', () => {
  it('reports what this Schematic uses and the files lack, never the stand-in texture', () => {
    const used = [new Set(['minecraft:block/a', MISSING_TEXTURE]), new Set(['tuff-kit:glyph/x'])];
    expect(missingTextures([MISSING_TEXTURE, 'minecraft:block/a', 'minecraft:block/other'], used)).toEqual(['minecraft:block/a']);
  });
});
