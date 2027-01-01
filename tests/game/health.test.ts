import { describe, expect, it } from 'vitest';
import { createRng } from '../../src/analysis/util.ts';
import { Health } from '../../src/game/health.ts';
import type { Judgement } from '../../src/types.ts';

const WEIGHTS = [1, 0.9, 0.6, 0.3, 0];

/** Share of 300 runs of 1000 hits that end early, and the accuracy behind them. Bad hits come in clusters. */
function runs(shares: number[], seed = 1): { failed: number; accuracy: number } {
  const rng = createRng(seed);
  let failed = 0;
  let accuracy = 0;
  for (let run = 0; run < 300; run++) {
    const health = new Health();
    for (let i = 0; i < 1000; i++) {
      const harder = i % 150 < 50 ? 1.6 : 0.7;
      const x = rng();
      let judgement = 0;
      // From a miss upwards, so that a hard passage has more of what is bad.
      for (let sum = 0, j = 4; j > 0; j--) {
        sum += shares[j] * (j > 1 ? harder : 1);
        if (x < sum) {
          judgement = j;
          break;
        }
      }
      accuracy += WEIGHTS[judgement] / 300_000;
      health.judged(judgement as Judgement);
    }
    if (health.value === 0) failed++;
  }
  return { failed: failed / 300, accuracy };
}

describe('health', () => {
  it('lets a player with about 80% accuracy through', () => {
    const { failed, accuracy } = runs([0.5, 0.25, 0.08, 0.05, 0.12]);
    expect(accuracy).toBeGreaterThan(0.76);
    expect(accuracy).toBeLessThan(0.82);
    expect(failed).toBeLessThan(0.02);
  });

  it('ends most runs with 60% accuracy', () => {
    const { failed, accuracy } = runs([0.28, 0.2, 0.14, 0.1, 0.28]);
    expect(accuracy).toBeLessThan(0.62);
    expect(failed).toBeGreaterThan(0.95);
  });

  it('is empty after 23 misses in a row, and stays empty', () => {
    const health = new Health();
    for (let i = 0; i < 22; i++) health.judged(4);
    expect(health.value).toBeGreaterThan(0);
    health.judged(4);
    expect(health.value).toBe(0);
    health.judged(0);
    expect(health.value).toBe(0);
  });

  it('never goes beyond full', () => {
    const health = new Health();
    health.judged(0);
    expect(health.value).toBe(1);
  });
});
