import { describe, expect, it } from 'vitest';
import { Fever } from '../../src/game/fever.ts';

const settle = (combo: number, fever = new Fever()): Fever => {
  for (let i = 0; i < 600; i++) fever.step(combo, 16.7);
  return fever;
};

describe('fever', () => {
  it('needs a combo of 50, and grows at 100 and 200', () => {
    expect([0, 49, 50, 99, 100, 200, 900].map((combo) => settle(combo).level)).toEqual([0, 0, 0.4, 0.4, 0.7, 1, 1]);
  });

  it('never jumps, and goes out completely when the combo breaks', () => {
    const fever = new Fever();
    let last = 0;
    for (let i = 0; i < 2000; i++) {
      // The combo breaks again and again, as it does for most players.
      fever.step(i % 400 < 300 ? 250 : 0, 16.7);
      expect(Math.abs(fever.level - last)).toBeLessThan(0.04);
      last = fever.level;
    }
    expect(settle(0, fever).level).toBe(0);
  });

  it('is the same at any frame rate', () => {
    const at = (ms: number): number => {
      const fever = new Fever();
      for (let t = 0; t < 800; t += ms) fever.step(200, ms);
      return fever.level;
    };
    expect(at(4)).toBeCloseTo(at(16), 6);
  });
});
