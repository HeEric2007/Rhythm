import { clamp } from './util.ts';

/** Samples per envelope step; just under 1 ms at the analysis rate. */
const STEP = 22;

/** Borders between the bands, Hz. */
const SPLITS = [150, 500, 1500, 4500];
/** Per band: steps after, steps before, filter delay. */
const SHAPES = [[18, 26, 2], [14, 20, 0.8], [10, 16, 0.3], [8, 13, 0.1], [7, 12, 0]];

interface Band {
  /** Mean energy per step, as prefix sums. */
  sum: Float64Array;
  /** Energy of loud moments nearby. */
  loud: Float32Array;
  /** Steps compared after and before a possible attack. */
  after: number;
  before: number;
  /** Delay of the filter, in steps. */
  delay: number;
}

export interface Attack {
  /** Seconds. */
  time: number;
  /** Rise in dB, less when the new sound is quiet for its surroundings. Above 8 is a clear hit. */
  rise: number;
}

/**
 * Looks at the waveform itself. The spectrogram knows that something changed but blurs the moment
 * over its window and also reacts to slides and noise; here an attack is a jump in energy in
 * one of five bands, placed to the millisecond.
 */
export class AttackFinder {
  private readonly bands: Band[];
  private readonly steps: number;
  private readonly rate: number;

  constructor(x: Float32Array, sampleRate: number) {
    this.rate = sampleRate / STEP;
    const steps = Math.floor(x.length / STEP);
    this.steps = steps;
    const energy = SPLITS.map(() => new Float32Array(steps)).concat(new Float32Array(steps));
    const poles = SPLITS.map((hz) => 1 - Math.exp((-2 * Math.PI * hz) / sampleRate));
    // Each stage takes the lowest band off (two poles) and hands the rest to the next one.
    const one = new Float64Array(SPLITS.length), two = new Float64Array(SPLITS.length);
    const power = new Float64Array(energy.length);
    for (let s = 0; s < steps; s++) {
      power.fill(0);
      for (let i = s * STEP, end = i + STEP; i < end; i++) {
        let rest = x[i];
        for (let b = 0; b < poles.length; b++) {
          one[b] += poles[b] * (rest - one[b]);
          two[b] += poles[b] * (one[b] - two[b]);
          const low = two[b];
          rest -= low;
          power[b] += low * low;
        }
        power[poles.length] += rest * rest;
      }
      for (let b = 0; b < energy.length; b++) energy[b][s] = power[b] / STEP;
    }
    let all = 0;
    for (const e of energy) for (let s = 0; s < steps; s++) all += e[s];
    const floor = (1e-3 * all) / Math.max(1, steps);
    this.bands = energy.map((e, b) => band(e, floor, SHAPES[b][0], SHAPES[b][1], SHAPES[b][2]));
  }

  /** The clearest attack within `reach` seconds of `time`. */
  near(time: number, reach: number): Attack {
    const centre = time * this.rate, r = reach * this.rate;
    let bestRise = 0, bestAt = centre;
    for (const b of this.bands) {
      let rise = 0, at = 0;
      const from = Math.max(1, Math.ceil(centre - r + b.delay)), to = Math.min(this.steps - 2, Math.floor(centre + r + b.delay));
      for (let k = from; k <= to; k++) {
        const v = riseAt(b, k);
        if (v > rise) { rise = v; at = k; }
      }
      // Noise bursts can grow a little after they start; the first big jump is what counts.
      for (let k = from; k < at; k++) if (riseAt(b, k) > 0.85 * rise) { at = k; break; }
      if (rise > bestRise) { bestRise = rise; bestAt = startOf(b, at) - b.delay; }
    }
    return { time: Math.max(0, bestAt / this.rate), rise: bestRise };
  }
}

function band(e: Float32Array, floor: number, after: number, before: number, delay: number): Band {
  const n = e.length;
  const sum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + e[i];
  const loud = new Float32Array(n);
  const fade = Math.exp(-1 / 1500);
  const level = (i: number) => (sum[Math.min(n, i + after)] - sum[i]) / after;
  let v = 0;
  for (let i = 0; i < n; i++) loud[i] = v = Math.max(level(i), v * fade, floor);
  v = 0;
  for (let i = n - 1; i >= 0; i--) {
    v = Math.max(level(i), v * fade);
    // Louder of the two directions would let one crash hide the bars before it.
    loud[i] = Math.max(floor, Math.sqrt(loud[i] * Math.max(v, floor)));
  }
  return { sum, loud, after, before, delay };
}

const mean = (sum: Float64Array, from: number, to: number) => {
  const a = Math.max(0, from), b = Math.min(sum.length - 1, to);
  return b > a ? (sum[b] - sum[a]) / (b - a) : 0;
};

function riseAt(b: Band, k: number): number {
  const hush = 0.02 * b.loud[k] + 1e-12;
  const now = mean(b.sum, k, k + b.after);
  const db = 10 * Math.log10((now + hush) / (mean(b.sum, k - b.before, k) + hush));
  return db > 0 ? db * Math.sqrt(Math.min(1, now / b.loud[k])) : 0;
}

/** Where the energy passes 40% of its climb, in fractional steps. */
function startOf(b: Band, k: number): number {
  const short = Math.max(1, Math.round(b.after / 7));
  const level = (i: number) => mean(b.sum, i - short, i + short);
  let top = k, peak = -1;
  for (let i = k - 2; i < k + b.after; i++) {
    const v = level(i);
    if (v > peak) { peak = v; top = i; }
  }
  const base = mean(b.sum, k - b.before, k - 4);
  const limit = base + 0.4 * (peak - base);
  let i = top;
  while (i > k - 8 && level(i - 1) > limit) i--;
  const hi = level(i), lo = level(i - 1);
  return i - (hi > lo ? clamp((hi - limit) / (hi - lo), 0, 1) : 0);
}
