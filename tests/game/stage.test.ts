import { describe, expect, it } from 'vitest';
import { planCountdown } from '../../src/game/countdown.ts';
import { layoutStage, NO_INSETS } from '../../src/game/layout.ts';

describe('layoutStage', () => {
  it('centres a highway of 64 to 112 px lanes', () => {
    for (const [w, h, dpr] of [[1440, 900, 2], [1024, 700, 1], [700, 1000, 1.5], [2560, 1440, 1]]) {
      const l = layoutStage(w * dpr, h * dpr, dpr, 'down', NO_INSETS);
      expect(l.lane / dpr).toBeGreaterThanOrEqual(64);
      expect(l.lane / dpr).toBeLessThanOrEqual(112);
      expect(Math.abs(l.left + l.lane * 2 - (w * dpr) / 2)).toBeLessThanOrEqual(1);
      expect(Number.isInteger(l.left) && Number.isInteger(l.lane)).toBe(true);
    }
  });

  it('fills a phone and respects its insets', () => {
    const safe = { top: 47, right: 0, bottom: 34, left: 0 };
    const l = layoutStage(390 * 2, 844 * 2, 2, 'down', safe);
    expect(l.lane * 4).toBeGreaterThan(390 * 2 - 4);
    expect(l.narrow).toBe(true);
    expect(l.hudTop).toBeGreaterThanOrEqual(47 * 2);
    expect(l.top).toBeGreaterThan(l.hudTop);
    expect(l.errorBar).toBeLessThan((844 - 34) * 2);
  });

  it('keeps receptor and travel consistent in both directions', () => {
    const down = layoutStage(1440, 900, 1, 'down', NO_INSETS);
    expect(down.receptor - down.travel).toBe(down.top);
    const up = layoutStage(1440, 900, 1, 'up', NO_INSETS);
    expect(up.receptor + up.travel).toBe(up.bottom);
    expect(up.errorBar).toBeLessThan(up.receptor);
  });
});

describe('circles', () => {
  it('fit their lane, stay round and leave room for the timing bar', () => {
    for (const [w, h] of [[1440, 900], [1280, 720], [390, 844], [844, 390], [2560, 1440]]) {
      for (const view of ['stage', 'flat'] as const) {
        const l = layoutStage(w, h, 1, 'down', NO_INSETS, view);
        expect(l.noteW).toBe(l.noteH);
        expect(l.noteW).toBeLessThan(l.lane);
        expect(l.noteW).toBeGreaterThan(l.lane * 0.84);
        expect(l.receptor + l.noteW / 2).toBeLessThan(l.errorBar);
        expect(l.errorBar).toBeLessThan(h - 4);
      }
    }
  });
});

describe('the 3D camera', () => {
  // The same projection as in the vertex shader.
  const project = (l: ReturnType<typeof layoutStage>, y: number): number =>
    l.horizon + (l.receptor - l.horizon) / (1 + (l.receptor - y) / l.focal);

  it('starts the highway near the top of the picture and lets notes leave at the bottom', () => {
    for (const [w, h] of [[1440, 900], [390, 844], [844, 390], [2560, 1080]]) {
      const l = layoutStage(w, h, 1, 'down', NO_INSETS, 'stage');
      expect(project(l, l.receptor)).toBeCloseTo(l.receptor);
      expect(project(l, l.top)).toBeGreaterThanOrEqual(0);
      expect(project(l, l.top)).toBeLessThan(h * 0.2);
      expect(Math.abs(project(l, l.bottom) - h)).toBeLessThan(2);
      expect(l.lane * 4).toBeLessThanOrEqual(w);
      expect(l.lane).toBeGreaterThanOrEqual(44);
    }
  });

  it('brings notes in without a last-moment rush', () => {
    const l = layoutStage(1440, 900, 1, 'down', NO_INSETS, 'stage');
    // Screen speed grows with the square of the scale.
    const step = l.travel / 100;
    const fast = project(l, l.receptor) - project(l, l.receptor - step);
    const slow = project(l, l.top + step) - project(l, l.top);
    expect(fast / slow).toBeLessThan(7);
  });
});

describe('planCountdown', () => {
  const grid = (bpm: number): number[] => Array.from({ length: 300 }, (_, i) => 137 + (i * 60000) / bpm);

  it('counts on beats and gives about 1.5 s', () => {
    for (const bpm of [62, 90, 120, 128, 174, 210]) {
      const beats = grid(bpm);
      for (const at of [5000, 20123, 40777]) {
        const { from, step } = planCountdown(at, beats);
        expect(at - from).toBeGreaterThanOrEqual(2.5 * step - 1e-6);
        expect(at - from).toBeLessThan(3.5 * step + 1e-6);
        expect(at - from).toBeGreaterThan(850);
        expect(at - from).toBeLessThan(2500);
        const halves = (from - 137) / (30000 / bpm);
        expect(Math.abs(halves - Math.round(halves))).toBeLessThan(1e-6);
      }
    }
  });

  it('gives as much real time at another song speed', () => {
    for (const rate of [0.5, 0.75, 1.5]) {
      for (const bpm of [62, 128, 210]) {
        const { from, step } = planCountdown(20123, grid(bpm), rate);
        expect((20123 - from) / rate).toBeGreaterThan(850);
        expect((20123 - from) / rate).toBeLessThan(2500);
        expect(step / rate).toBeGreaterThan(350);
      }
    }
  });

  it('works without beats and before the first one', () => {
    expect(planCountdown(4000, []).from).toBe(2500);
    expect(planCountdown(-500, grid(120)).from).toBeLessThan(-500);
  });
});
