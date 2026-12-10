import { describe, expect, it } from 'vitest';
import type { FamilyEntry, FamilyMember } from '../../preload/api.ts';
import { familyBand, familyHalo, familyInk, sortByValue } from './family.ts';

const member = (color: string, value: number): FamilyMember => ({ id: `minecraft:${color}`, name: color, color, shape: 'full' as FamilyMember['shape'], value });

function family(id: string, value: number, members: FamilyMember[] = []): FamilyEntry {
  return { id, name: id, color: '#808080', value, hue: 0, chroma: 0, valueRange: [value, value], shapes: [], members };
}

describe('Family swatches', () => {
  it('uses dark text on light Families', () => {
    expect(familyInk({ value: 80 })).toBe('#111');
    expect(familyInk({ value: 30 })).toBe('#fff');
    expect(familyHalo({ value: 80 })).toContain('255');
  });

  it('makes a band of the distinct member colours, darkest first', () => {
    const band = familyBand({ members: [member('#cccccc', 80), member('#222222', 10), member('#222222', 12), member('#777777', 50)] });
    expect(band).toBe('linear-gradient(90deg, #222222 0% 33.33%, #777777 33.33% 66.67%, #cccccc 66.67% 100%)');
  });

  it('has no band for a Family of one colour', () => {
    expect(familyBand({ members: [member('#222222', 10), member('#222222', 11)] })).toBe('');
    expect(familyBand({ members: [] })).toBe('');
  });

  it('sorts ids dark to light, unknown ones last in their order', () => {
    const known = new Map([family('calcite', 85), family('deepslate', 30), family('spruce', 40)].map((f) => [f.id, f]));
    expect(sortByValue(['calcite', 'zzz', 'spruce', 'aaa', 'deepslate'], (id) => known.get(id))).toEqual(['deepslate', 'spruce', 'calcite', 'zzz', 'aaa']);
  });
});
