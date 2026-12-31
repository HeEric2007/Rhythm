import { createRng } from '../../src/analysis/util.ts';

export const SR = 22050;

type Mix = Float32Array;

export function click(out: Mix, t: number, gain = 0.8): void {
  const s = Math.round(t * SR);
  for (let i = 0; i < 220 && s + i < out.length; i++) {
    if (s + i >= 0) out[s + i] += gain * Math.exp(-i / 40) * Math.sin(2 * Math.PI * 1800 * (i / SR) + 0.8);
  }
}

export function kick(out: Mix, t: number, gain = 0.8): void {
  const s = Math.round(t * SR);
  let phase = 0;
  for (let i = 0; i < 0.22 * SR && s + i < out.length; i++) {
    const u = i / SR;
    phase += (2 * Math.PI * (48 + 130 * Math.exp(-u * 40))) / SR;
    if (s + i >= 0) out[s + i] += gain * Math.exp(-u * 16) * Math.sin(phase);
  }
}

export function noise(out: Mix, t: number, gain: number, decay: number, rng: () => number, highpass = false): void {
  const s = Math.round(t * SR);
  let last = 0;
  for (let i = 0; i < 6 * decay * SR && s + i < out.length; i++) {
    const n = rng() * 2 - 1;
    const v = highpass ? n - last : n;
    last = n;
    if (s + i >= 0) out[s + i] += gain * Math.exp(-i / SR / decay) * v;
  }
}

export function tone(out: Mix, t: number, dur: number, midi: number, gain = 0.2, decay = 0): void {
  const s = Math.round(t * SR);
  const hz = 440 * 2 ** ((midi - 69) / 12);
  for (let i = 0; i < dur * SR && s + i < out.length; i++) {
    const u = i / SR;
    let v = 0;
    for (let h = 1; h <= 4; h++) v += Math.sin(2 * Math.PI * hz * h * u) / h;
    const env = Math.min(1, u / 0.004) * Math.min(1, (dur - u) / 0.01) * (decay ? Math.exp(-u / decay) : 1);
    if (s + i >= 0) out[s + i] += gain * env * v;
  }
}

export interface TrackOptions {
  bpm: number;
  offset: number;
  seconds: number;
  noise?: number;
  sixteenths?: boolean;
  triplets?: boolean;
  melody?: boolean;
  seed?: number;
  /** Overrides the constant tempo: maps a beat number to seconds. */
  beatTime?: (beat: number) => number;
}

/** Rock/EDM-like loop: kick on 1 and 3, noise snare on 2 and 4, hats in between, optional melody. */
export function track(o: TrackOptions): Float32Array {
  const out = new Float32Array(Math.round(o.seconds * SR));
  const rng = createRng(o.seed ?? 7);
  const at = o.beatTime ?? ((b: number) => o.offset + (b * 60) / o.bpm);
  const scale = [57, 60, 62, 64, 67, 69, 72, 74];
  for (let b = 0; at(b) < o.seconds - 0.3; b++) {
    const t = (sub: number) => at(b) + (at(b + 1) - at(b)) * sub;
    if (b % 2 === 0) kick(out, t(0));
    else noise(out, t(0), 0.3, 0.04, rng);
    for (const s of o.triplets ? [0, 1 / 3, 2 / 3] : o.sixteenths ? [0, 0.25, 0.5, 0.75] : [0, 0.5]) {
      noise(out, t(s), 0.1, 0.012, rng, true);
    }
    if (o.melody) {
      const bar = Math.floor(b / 4) % 4;
      const step = b % 4;
      tone(out, t(0), (at(b + 1) - at(b)) * 0.48, scale[(bar + step * 2) % 8], 0.15);
      tone(out, t(0.5), (at(b + 1) - at(b)) * 0.45, scale[(bar + step * 2 + 1) % 8], 0.15);
    }
  }
  if (o.noise) for (let i = 0; i < out.length; i++) out[i] += o.noise * (rng() * 2 - 1);
  return out;
}
