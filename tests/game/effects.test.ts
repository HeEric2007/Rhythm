import { describe, expect, it } from 'vitest';
import { AGE, BURST_POWER, BURSTS, EFFECT, life, POWER, TIME } from '../../src/game/effects.ts';
import type { EffectStage } from '../../src/game/effects.ts';
import { layoutStage, NO_INSETS } from '../../src/game/layout.ts';
import { COLORS } from '../../src/game/palette.ts';
import { FLOATS } from '../../src/game/shaders.ts';
import { sanitizeSettings } from '../../src/store/settings.ts';

/** As the renderer does it, but it counts. */
function stage() {
  const buf = new Float32Array(200 * FLOATS);
  const made = {
    n: 0,
    buf,
    layout: layoutStage(1280, 800, 1, 'down', NO_INSETS, 'stage'),
    burstLane: Uint8Array.from({ length: BURSTS }, (_, k) => k % 4),
    burstKind: new Uint8Array(BURSTS),
    quad(color: number, space: number): number {
      expect(Number.isInteger(color) && color >= 0 && color < COLORS).toBe(true);
      const o = made.n++ * FLOATS;
      buf.fill(0, o, o + FLOATS);
      buf[o + 11] = 1;
      buf[o + 16] = space;
      return o;
    },
    cut(_lane: number, color: number, x: number, y: number, size: number, stroke: number, alpha: number): number {
      const o = made.quad(color, 2);
      buf.set([x, y - size / 2, size, size, size / 2, stroke], o);
      buf[o + 11] = alpha;
      return o;
    },
  };
  return made satisfies EffectStage & { n: number };
}

describe('hit effects', () => {
  it.each(Object.entries(EFFECT))('%s draws little, near the target and never nonsense', (_, effect) => {
    for (const kind of [0, 1, 2, 3, 4]) {
      for (let age = 0; age < 1; age += 0.04) {
        const s = stage();
        s.burstKind.fill(kind);
        life[AGE] = age;
        life[POWER] = BURST_POWER[kind];
        life[TIME] = (age * effect.ms) / 1000;
        effect.hit(s, 5);
        // All hits of the pool at once still fit in the instance array several times.
        expect(s.n).toBeLessThanOrEqual(32);
        const { lane, receptor, left } = s.layout;
        for (let i = 0; i < s.n; i++) {
          const q = s.buf.subarray(i * FLOATS, (i + 1) * FLOATS);
          expect(q.every(Number.isFinite)).toBe(true);
          expect(q[2]).toBeGreaterThanOrEqual(0);
          expect(q[11]).toBeGreaterThanOrEqual(0);
          expect(q[11]).toBeLessThanOrEqual(1);
          expect(Math.abs(q[0] + q[2] / 2 - left - 1.5 * lane)).toBeLessThan(2.5 * lane);
          expect(Math.abs(q[1] + q[3] / 2 - receptor)).toBeLessThan(2.5 * lane);
        }
      }
    }
  });

  it('are over within a second', () => {
    for (const { ms } of Object.values(EFFECT)) expect(ms).toBeLessThan(1000);
  });

  it('keep what is stored when it is known', () => {
    expect(sanitizeSettings({ effect: 'petals' }).effect).toBe('petals');
    expect(sanitizeSettings({ effect: ['none'] }).effect).toBe('sparks');
  });
});
