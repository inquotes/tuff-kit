import { describe, expect, it } from 'vitest';
import * as layers from './layerState.ts';

const SIZE_Y = 31;
const bounds = (s: layers.LayerState) => [s.settings.minY, s.settings.maxY];

describe('layer state', () => {
  it('starts with every layer shown', () => {
    expect(bounds(layers.initialLayerState(SIZE_Y))).toEqual([0, 30]);
  });

  it('cuts and steps the top, keeping the bottom', () => {
    let s = layers.cutAt(layers.initialLayerState(SIZE_Y), SIZE_Y, 12);
    expect(bounds(s)).toEqual([0, 12]);
    for (let i = 0; i < 10; i++) s = layers.stepTop(s, SIZE_Y, -1);
    expect(bounds(s)).toEqual([0, 2]);
    for (let i = 0; i < 5; i++) s = layers.stepTop(s, SIZE_Y, -1);
    expect(bounds(s)).toEqual([0, 0]);
  });

  it('shows exactly the layer cut at in single-layer mode (the harness sequence)', () => {
    let s = layers.cutAt(layers.initialLayerState(SIZE_Y), SIZE_Y, 12);
    for (let i = 0; i < 10; i++) s = layers.stepTop(s, SIZE_Y, -1);
    s = layers.setSingle(s, SIZE_Y, true);
    expect(bounds(s)).toEqual([2, 2]);
    s = layers.cutAt(s, SIZE_Y, 6);
    expect(bounds(s)).toEqual([6, 6]);
    s = layers.stepBottom(s, SIZE_Y, 3);
    expect(bounds(s)).toEqual([9, 9]);
    s = layers.stepTop(s, SIZE_Y, -4);
    expect(bounds(s)).toEqual([5, 5]);
  });

  it('keeps both bounds equal whatever moves in single-layer mode', () => {
    let s = layers.setSingle(layers.initialLayerState(SIZE_Y), SIZE_Y, true);
    expect(bounds(s)).toEqual([30, 30]);
    s = layers.setLayers(s, SIZE_Y, 4, 30, 'min');
    expect(bounds(s)).toEqual([4, 4]);
    s = layers.setLayers(s, SIZE_Y, 4, 99, 'max');
    expect(bounds(s)).toEqual([30, 30]);
    s = layers.setLayers(s, SIZE_Y, -5, 30, 'min');
    expect(bounds(s)).toEqual([0, 0]);
  });

  it('gives the bottom bound back when single-layer mode is turned off', () => {
    let s = layers.setLayers(layers.initialLayerState(SIZE_Y), SIZE_Y, 3, 20, 'min');
    s = layers.setSingle(s, SIZE_Y, true);
    expect(bounds(s)).toEqual([20, 20]);
    s = layers.cutAt(s, SIZE_Y, 10);
    s = layers.setSingle(s, SIZE_Y, false);
    expect(s.single).toBe(false);
    expect(bounds(s)).toEqual([3, 10]);
    // The old bottom above the layer shown: down to that layer.
    s = layers.setSingle(layers.setSingle(layers.setLayers(s, SIZE_Y, 8, 10, 'min'), SIZE_Y, true), SIZE_Y, true);
    s = layers.cutAt(s, SIZE_Y, 5);
    expect(bounds(layers.setSingle(s, SIZE_Y, false))).toEqual([5, 5]);
  });

  it('cuts below the bottom bound by lowering it', () => {
    const s = layers.setLayers(layers.initialLayerState(SIZE_Y), SIZE_Y, 10, 30, 'min');
    expect(bounds(layers.cutAt(s, SIZE_Y, 4))).toEqual([4, 4]);
  });

  it('hides and shows Regions without touching the layers', () => {
    let s = layers.cutAt(layers.initialLayerState(SIZE_Y), SIZE_Y, 7);
    s = layers.setRegionHidden(s, 2, true);
    s = layers.setRegionHidden(s, 0, true);
    s = layers.setRegionHidden(s, 2, false);
    expect([...s.settings.hiddenRegions]).toEqual([0]);
    expect(bounds(s)).toEqual([0, 7]);
  });

  it('compares settings by value', () => {
    const a = layers.initialLayerState(SIZE_Y).settings;
    expect(layers.sameSettings(a, { ...a, hiddenRegions: new Set() })).toBe(true);
    expect(layers.sameSettings(a, { ...a, maxY: 3 })).toBe(false);
    expect(layers.sameSettings(a, { ...a, hiddenRegions: new Set([1]) })).toBe(false);
    expect(layers.sameSettings(a, undefined)).toBe(false);
  });
});

describe('Latest (coalesced re-mesh)', () => {
  const manual = () => {
    const queued: (() => void)[] = [];
    return { schedule: (run: () => void) => queued.push(run), flush: () => queued.splice(0).forEach((run) => run()), queued };
  };

  it('runs once per burst, with the newest value', () => {
    const timer = manual();
    const ran: number[] = [];
    const latest = new layers.Latest<number>((v) => ran.push(v), timer.schedule);
    latest.request(1);
    latest.request(2);
    latest.request(3);
    expect(latest.idle).toBe(false);
    expect(timer.queued.length).toBe(1);
    timer.flush();
    expect(ran).toEqual([3]);
    expect(latest.idle).toBe(true);
    latest.request(4);
    timer.flush();
    expect(ran).toEqual([3, 4]);
  });

  it('never applies an older value after a newer one, even if callbacks fire late', () => {
    const timer = manual();
    const ran: number[] = [];
    const latest = new layers.Latest<number>((v) => ran.push(v), timer.schedule);
    latest.request(1);
    const stale = timer.queued.shift()!;
    latest.cancel(); // a new Schematic
    latest.request(2);
    timer.flush();
    stale(); // the old callback fires after the new one
    expect(ran).toEqual([2]);
  });

  it('lets work request again from inside a run', () => {
    const timer = manual();
    const ran: number[] = [];
    const latest: layers.Latest<number> = new layers.Latest<number>((v) => {
      ran.push(v);
      if (v === 1) latest.request(5);
    }, timer.schedule);
    latest.request(1);
    timer.flush();
    timer.flush();
    expect(ran).toEqual([1, 5]);
  });
});
