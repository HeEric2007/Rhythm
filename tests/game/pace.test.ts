import { describe, expect, it } from 'vitest';
import { PaceGuard } from '../../src/game/pace.ts';

const run = (guard: PaceGuard, frames: number, gap: (quality: number) => number): void => {
  for (let i = 0; i < frames; i++) guard.frame(gap(guard.quality));
};

describe('PaceGuard', () => {
  it('leaves a smooth display alone, at any refresh rate and through single hitches', () => {
    for (const gap of [16.7, 8.3, 6.9]) {
      const g = new PaceGuard();
      run(g, 2000, () => gap);
      for (let i = 0; i < 2000; i++) g.frame(i % 100 === 0 ? 90 : gap);
      expect(g.quality).toBe(2);
    }
  });

  it('gives up scenery when that makes frames faster', () => {
    const g = new PaceGuard();
    run(g, 2000, (q) => (q === 2 ? 33.3 : 16.7));
    expect(g.quality).toBe(1);
    const weak = new PaceGuard();
    run(weak, 2000, (q) => [25, 34, 40][q]);
    expect(weak.quality).toBe(0);
  });

  it('restores everything when the browser itself is capped at 30 fps', () => {
    const g = new PaceGuard();
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      g.frame(33.3 + (i % 2) * 0.1);
      seen.add(g.quality);
    }
    expect(g.quality).toBe(2);
    expect(seen.has(0)).toBe(false);
  });
});
