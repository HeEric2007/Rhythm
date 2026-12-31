import { describe, expect, it } from 'vitest';
import { renderBreak, renderTick } from '../../src/audio/hitsounds.ts';

describe('hit sounds', () => {
  for (const [name, samples] of [
    ['tick', renderTick(48000, 1, 1)],
    ['high tick', renderTick(44100, 1.155, 1)],
    ['break', renderBreak(48000)],
  ] as const) {
    it(`${name}: starts and ends silent, never clips`, () => {
      let peak = 0;
      for (const v of samples) peak = Math.max(peak, Math.abs(v));
      expect(Math.abs(samples[0])).toBeLessThan(0.001);
      expect(Math.abs(samples[samples.length - 1])).toBeLessThan(0.001);
      expect(peak).toBeGreaterThan(0.1);
      expect(peak).toBeLessThan(0.95);
    });
  }

  it('peaks within 3 ms, so that it feels immediate', () => {
    const samples = renderTick(48000, 1, 1);
    let at = 0;
    samples.forEach((v, i) => {
      if (Math.abs(v) > Math.abs(samples[at])) at = i;
    });
    expect(at / 48).toBeLessThan(3);
  });
});
