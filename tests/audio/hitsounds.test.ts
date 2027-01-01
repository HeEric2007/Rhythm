import { describe, expect, it } from 'vitest';
import { renderBreak, renderTick } from '../../src/audio/hitsounds.ts';
import { MAX_SECONDS, packSound, trimSound, unpackSound } from '../../src/audio/ownsound.ts';
import { renderBell, renderClap, renderDrum, renderSoft } from '../../src/audio/soundpacks.ts';

describe('hit sounds', () => {
  for (const [name, samples] of [
    ['tick', renderTick(48000, 1, 1)],
    ['high tick', renderTick(44100, 1.155, 1)],
    ['break', renderBreak(48000)],
    ['clap', renderClap(48000, 1, 1)],
    ['drum', renderDrum(44100, 1, 1)],
    ['bell', renderBell(48000, 1.155, 1)],
    ['soft', renderSoft(48000, 1, 1)],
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

describe('every hit sound', () => {
  it.each(Object.entries({ renderTick, renderClap, renderDrum, renderBell, renderSoft }))('%s is heard the moment it is played', (_, render) => {
    for (const rate of [44100, 48000]) {
      const samples = render(rate, 1, 1);
      const peak = samples.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
      expect(samples.findIndex((v) => Math.abs(v) > peak * 0.3) / rate).toBeLessThan(0.001);
      // And it only gets quieter from there.
      const energy = (from: number): number => samples.subarray(Math.round(from * rate), Math.round((from + 0.01) * rate)).reduce((a, v) => a + v * v, 0);
      for (let at = 0.01; at < samples.length / rate; at += 0.01) expect(energy(at)).toBeLessThan(energy(0));
    }
  });
});

describe('a sound of their own', () => {
  const rate = 8000;
  const recorded = (silence: number, seconds: number, loud: number): Float32Array =>
    Float32Array.from({ length: Math.round((silence + seconds) * rate) }, (_, i) => (i < silence * rate ? 0.002 * loud * Math.sin(i) : loud * Math.cos(i * 0.9)));

  it('starts with its attack and has an even level', () => {
    const sound = trimSound([recorded(0.25, 0.3, 0.05)], rate)!;
    const [x] = sound.channels;
    expect(x.length / rate).toBeCloseTo(0.3, 1);
    expect(x.findIndex((v) => Math.abs(v) > 0.3) / rate).toBeLessThan(0.002);
    expect(Math.max(...x)).toBeCloseTo(0.7, 1);
    expect(Math.abs(x[0])).toBeLessThan(0.001);
    expect(Math.abs(x[x.length - 1])).toBeLessThan(0.001);
  });

  it('is cut after a second, keeps its stereo image and no third channel', () => {
    const sound = trimSound([recorded(0, 3, 1), recorded(0, 3, 0.5), recorded(0, 3, 1)], rate)!;
    expect(sound.channels.map((c) => c.length)).toEqual([rate * MAX_SECONDS, rate * MAX_SECONDS]);
    expect(Math.max(...sound.channels[1])).toBeCloseTo(0.35, 1);
  });

  it('is refused when there is nothing to hear', () => {
    expect(trimSound([new Float32Array(500)], rate)).toBeNull();
    expect(trimSound([new Float32Array(0)], rate)).toBeNull();
    expect(trimSound([new Float32Array(500).fill(NaN)], rate)).toBeNull();
  });

  it('survives being stored, and nothing else does', () => {
    const sound = trimSound([recorded(0, 0.2, 1)], rate)!;
    const packed = packSound(sound);
    const back = unpackSound(packed)!;
    expect(back.rate).toBe(rate);
    back.channels[0].forEach((v, i) => expect(v).toBeCloseTo(sound.channels[0][i], 3));
    for (const bad of [null, 'x', {}, { rate, channels: [] }, { rate: 1e9, channels: packed.channels }, { rate, channels: [new ArrayBuffer(3)] }, { rate, channels: [new ArrayBuffer(1e6)] }, { rate, channels: [packed.channels[0], new ArrayBuffer(8)] }, { rate, channels: ['ab'] }]) {
      expect(unpackSound(bad)).toBeNull();
    }
  });
});
