import { describe, expect, it } from 'vitest';
import { planCountdown } from '../../src/game/countdown.ts';
import { layoutStage, NO_INSETS } from '../../src/game/layout.ts';
import { DEFAULT_SHAPE, sanitizeShape, SHAPE_RANGE } from '../../src/store/layout.ts';
import { COMBO_PLACES, SCORE_PLACES, type StageShape } from '../../src/types.ts';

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

describe('a stage of their own', () => {
  const screens = [[1440, 900, 1], [1280, 720, 1], [390, 844, 3], [360, 640, 2], [844, 390, 2], [700, 1000, 1.5], [2560, 1080, 1], [1024, 1366, 2], [640, 400, 1]] as const;
  const safe = { top: 20, right: 10, bottom: 20, left: 10 };
  const shapes: StageShape[] = [];
  const extremes = (key: keyof typeof SHAPE_RANGE): number[] => [SHAPE_RANGE[key][0], DEFAULT_SHAPE[key], SHAPE_RANGE[key][1]];
  for (const noteSize of extremes('noteSize')) for (const laneWidth of extremes('laneWidth')) for (const camera of extremes('camera')) {
    for (const combo of COMBO_PLACES) for (const score of SCORE_PLACES) shapes.push({ noteSize, laneWidth, camera, combo, score });
  }
  const views = [['stage', 'down'], ['flat', 'down'], ['flat', 'up']] as const;
  const each = (check: (l: ReturnType<typeof layoutStage>, shape: StageShape, deep: boolean, dpr: number) => void): void => {
    for (const [w, h, dpr] of screens) for (const [view, scroll] of views) for (const shape of shapes) {
      check(layoutStage(w * dpr, h * dpr, dpr, scroll, safe, view, true, shape), shape, view === 'stage', dpr);
    }
  };

  it('is the usual one until something is changed', () => {
    for (const [w, h, dpr] of screens) for (const [view, scroll] of views) {
      expect(layoutStage(w * dpr, h * dpr, dpr, scroll, safe, view, true, { ...DEFAULT_SHAPE })).toEqual(layoutStage(w * dpr, h * dpr, dpr, scroll, safe, view));
    }
  });

  it('keeps every note in its lane and on the screen', () => {
    each((l, _, deep, dpr) => {
      expect(l.noteW).toBeLessThanOrEqual(l.lane - 2 * dpr);
      expect(l.left).toBeGreaterThanOrEqual(0);
      expect(l.left + l.lane * 4).toBeLessThanOrEqual(l.width);
      expect(l.lane / dpr).toBeGreaterThan(40);
      expect(Math.abs(l.left + l.lane * 2 - l.cx)).toBeLessThanOrEqual(1);
      expect(l.receptor - l.noteH / 2).toBeGreaterThan(0);
      expect(l.receptor + l.noteH / 2).toBeLessThan(l.height);
      expect(l.errorBar).toBeGreaterThan(0);
      expect(l.errorBar).toBeLessThan(l.height);
      // Where they appear, notes are inside the picture too.
      if (deep) {
        const scale = l.focal / (l.focal + l.travel);
        const y = l.horizon + l.focal * scale;
        expect(y - (l.noteH * scale) / 2).toBeGreaterThanOrEqual(0);
      }
    });
  });

  it('never moves the beat: notes meet the receptor at any camera angle', () => {
    each((l, shape, deep) => {
      if (!deep) return;
      const y = (away: number): number => l.horizon + l.focal / (1 + away / l.focal);
      expect(y(0)).toBeCloseTo(l.receptor);
      expect(l.focal / (l.focal + l.travel)).toBeCloseTo(shape.camera, 2);
      expect(l.receptor - l.travel).toBe(l.top);
    });
  });

  it('keeps combo and score on the screen, and beside the highway when they belong there', () => {
    each((l, shape) => {
      const digits = l.comboText * 2.75;
      expect(l.comboX - digits / 2).toBeGreaterThanOrEqual(0);
      expect(l.comboX + digits / 2).toBeLessThanOrEqual(l.width);
      // Never on the side of the score.
      if (l.comboX !== l.cx && !l.narrow) expect(Math.sign(l.comboX - l.cx)).toBe(l.hudRight < l.cx ? 1 : -1);
      expect(l.combo - l.comboText / 2).toBeGreaterThanOrEqual(0);
      expect(l.combo + l.comboText / 2).toBeLessThan(l.height);
      if (shape.combo === 'off') expect(l.comboText).toBe(0);
      const block = l.scoreText * 7.6;
      expect(l.hudRight - block).toBeGreaterThanOrEqual(0);
      expect(l.hudRight).toBeLessThanOrEqual(l.width);
      expect(l.hudTop).toBeGreaterThan(0);
      expect(l.hudTop + 2.5 * l.scoreText).toBeLessThan(l.height);
      // The last line, with the distance to the best run.
      if (!l.narrow) expect(l.hudTop + l.scoreText * 1.24 + 30 * l.scale + l.accuracyText * 2.35).toBeLessThan(l.height);
      const middle = l.hudTop + 2 * l.scoreText;
      const half = 2 * l.lane * (l.focal > 0 ? (middle - l.horizon) / l.focal : 1);
      if (l.hudBacked && l.hudRight < l.cx) expect(l.hudRight).toBeLessThan(l.cx - half);
      if (shape.score.startsWith('bottom') && l.hudTop > l.height / 2) expect(Math.abs(l.hudRight - block / 2 - l.cx)).toBeGreaterThan(l.lane * 2);
    });
  });

  it('accepts only what the sliders can make', () => {
    expect(sanitizeShape({ noteSize: 9, laneWidth: -1, camera: NaN, combo: 'moon', score: 'bottomLeft' })).toEqual({ ...DEFAULT_SHAPE, noteSize: 1.1, laneWidth: 0.7, score: 'bottomLeft' });
    expect(sanitizeShape('x')).toEqual(DEFAULT_SHAPE);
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
