import { BANDS, FPS, frameAt, frameTime, type Features, type Onset } from './onsets.ts';
import { clamp, percentile } from './util.ts';

export interface BeatGrid {
  /** Median tempo. */
  bpm: number;
  /** Seconds, covering the whole song from the first beat >= 0. */
  beats: Float64Array;
  /** Index (0 to 3) of the first downbeat. */
  downbeat: number;
  steady: boolean;
}

const MIN_BPM = 78;
const MAX_BPM = 195;

export function trackBeats(f: Features, onsets: Onset[], duration: number): BeatGrid {
  const pulses = onsets.map((o) => ({ t: o.time, w: pulseWeight(o) }));
  let bpm = 120, phase = onsets[0]?.time ?? 0, steady = true;

  if (onsets.length >= 6) {
    const envelope = sharpen(f.total);
    bpm = refine(pulses, coarseTempo(envelope, onsets, pulses), duration);
    const fit = fitGrid(onsets, bpm, duration);
    bpm = fit.bpm;
    phase = fit.phase;
    steady = isSteady(onsets, bpm, phase);
    if (!steady) {
      const beats = extend(smoothBeats(followBeats(envelope, bpm), onsets), duration);
      const gaps: number[] = [];
      for (let i = 1; i < beats.length; i++) gaps.push(beats[i] - beats[i - 1]);
      return { bpm: 60 / percentile(gaps, 0.5), beats, downbeat: findDownbeat(f, onsets, beats), steady };
    }
  }

  const period = 60 / bpm;
  let first = phase - Math.floor(phase / period) * period;
  if (period - first < 1e-6) first = 0;
  const beats = new Float64Array(Math.max(2, Math.floor((duration - first) / period) + 1));
  for (let i = 0; i < beats.length; i++) beats[i] = first + i * period;
  return { bpm, beats, downbeat: findDownbeat(f, onsets, beats), steady };
}

interface Pulse { t: number; w: number }

function pulseWeight(o: Onset): number {
  return Math.min(1.2, o.strength) * (0.6 + 0.4 * Math.min(1, o.low));
}

/** Local mean removed and half-wave rectified, so only accents remain. */
function sharpen(env: Float32Array): Float32Array {
  const out = new Float32Array(env.length);
  const reach = Math.round(FPS * 0.4);
  const cap = 1.5 * percentile(env.filter((v) => v > 0.12), 0.9) + 1e-6;
  let sum = 0;
  for (let i = 0; i < Math.min(reach, env.length); i++) sum += env[i];
  for (let i = 0; i < env.length; i++) {
    if (i + reach < env.length) sum += env[i + reach];
    if (i - reach - 1 >= 0) sum -= env[i - reach - 1];
    out[i] = Math.max(0, Math.min(env[i], cap) - sum / (2 * reach + 1));
  }
  return out;
}

function autocorrelate(env: Float32Array, from: number, to: number, maxLag: number): Float32Array {
  const ac = new Float32Array(maxLag + 1);
  for (let lag = 0; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = from + lag; i < to; i++) sum += env[i] * env[i - lag];
    ac[lag] = sum / Math.max(1, to - from - lag);
  }
  const zero = ac[0] || 1;
  for (let i = 0; i <= maxLag; i++) ac[i] /= zero;
  return ac;
}

function lagValue(ac: Float32Array, lag: number): number {
  // Peaks are a few frames wide, so look one frame around the ideal position.
  const i = Math.round(lag);
  if (i + 1 >= ac.length || i < 1) return 0;
  return Math.max(ac[i - 1], ac[i], ac[i + 1]);
}

function tempoPrior(bpm: number): number {
  const d = Math.log2(bpm / 128) / 0.75;
  return Math.exp(-0.5 * d * d);
}

/** Length of the mean pulse vector at `freq`, averaged over 12 s windows so that drift does not hurt. */
function localPulse(pulses: Pulse[], freq: number): number {
  let total = 0, weight = 0;
  for (let i = 0; i < pulses.length;) {
    const end = pulses[i].t + 12;
    let re = 0, im = 0, sum = 0;
    for (; i < pulses.length && pulses[i].t < end; i++) {
      const a = 2 * Math.PI * freq * pulses[i].t;
      re += pulses[i].w * Math.cos(a);
      im += pulses[i].w * Math.sin(a);
      sum += pulses[i].w;
    }
    total += Math.hypot(re, im);
    weight += sum;
  }
  return weight > 0 ? total / weight : 0;
}

function coarseTempo(env: Float32Array, onsets: Onset[], pulses: Pulse[]): number {
  const maxLag = Math.min(env.length - 1, Math.ceil((FPS * 60 * 4) / MIN_BPM) + 2);
  const ac = autocorrelate(env, 0, env.length, maxLag);

  const periodicity = (bpm: number) => {
    const lag = (FPS * 60) / bpm;
    return 0.4 * lagValue(ac, lag) + 0.3 * lagValue(ac, 2 * lag) + 0.3 * lagValue(ac, 4 * lag);
  };
  const grid: { bpm: number; v: number }[] = [];
  for (let bpm = 60; bpm <= 240; bpm *= 1.005) grid.push({ bpm, v: periodicity(bpm) });
  const peaks = grid
    .filter((g, i) => i > 0 && i < grid.length - 1 && g.v >= grid[i - 1].v && g.v > grid[i + 1].v)
    .sort((a, b) => b.v - a.v)
    .slice(0, 8);

  const candidates: number[] = [];
  for (const p of peaks) {
    for (const ratio of [1, 2, 0.5, 1.5, 2 / 3, 4 / 3, 0.75]) {
      const bpm = p.bpm * ratio;
      if (bpm < MIN_BPM || bpm > MAX_BPM) continue;
      if (!candidates.some((c) => Math.abs(c / bpm - 1) < 0.008)) candidates.push(bpm);
    }
  }
  if (candidates.length === 0) return 120;

  const active = activeSeconds(onsets);
  const clear = onsets.reduce((n, o) => n + (o.strength > 0.3 ? 1 : 0), 0);
  let best = 120, bestScore = -1;
  for (const rough of candidates) {
    // Autocorrelation lags are whole frames; settle on the best nearby frequency first.
    let bpm = rough, pulse = -1;
    for (let r = 0.988; r <= 1.0121; r += 0.002) {
      const freq = (rough * r) / 60;
      const v = localPulse(pulses, freq) + 0.6 * localPulse(pulses, 2 * freq);
      if (v > pulse) { pulse = v; bpm = rough * r; }
    }
    const sixteenths = localPulse(pulses, (4 * bpm) / 60);
    // Most music has about two to four attacks per beat. This settles half against double time.
    const perBeat = clear / active / (bpm / 60);
    const density = Math.log2(Math.max(0.1, perBeat) / 2.7) / 1.1;
    const score = tempoPrior(bpm) * Math.exp(-0.5 * density * density)
      * (pulse + 0.25 * sixteenths + 1.2 * periodicity(bpm));
    if (score > bestScore) { bestScore = score; best = bpm; }
  }
  return best;
}

function activeSeconds(onsets: Onset[]): number {
  let sum = 0;
  for (let i = 1; i < onsets.length; i++) sum += Math.min(1.5, onsets[i].time - onsets[i - 1].time);
  return Math.max(0.5, sum);
}

/** Coherence of all pulses with a comb at `bpm`, over the whole song. */
function combFit(pulses: Pulse[], bpm: number, harmonics: 2 | 3): number {
  let r1 = 0, i1 = 0, r2 = 0, i2 = 0, r4 = 0, i4 = 0;
  const k = (2 * Math.PI * bpm) / 60;
  for (const { t, w } of pulses) {
    const c = Math.cos(k * t), s = Math.sin(k * t);
    const c2 = c * c - s * s, s2 = 2 * c * s;
    r1 += w * c;
    i1 += w * s;
    r2 += w * c2;
    i2 += w * s2;
    if (harmonics === 3) {
      r4 += w * (c2 * c2 - s2 * s2);
      i4 += w * 2 * c2 * s2;
    }
  }
  return Math.hypot(r1, i1) + Math.hypot(r2, i2) + Math.hypot(r4, i4);
}

function refine(pulses: Pulse[], bpm: number, duration: number): number {
  // A comb over T seconds resolves about 1/T Hz, so the search step has to shrink with length.
  const step = 60 / Math.max(10, duration) / 10;
  let best = bpm, bestFit = -1;
  const reach = Math.min(bpm * 0.012, 200 * step);
  for (let b = bpm - reach; b <= bpm + reach; b += step) {
    const v = combFit(pulses, b, 3);
    if (v > bestFit) { bestFit = v; best = b; }
  }
  for (let s = step / 2; s > 0.0005; s /= 2) {
    for (const b of [best - s, best + s]) {
      const v = combFit(pulses, b, 3);
      if (v > bestFit) { bestFit = v; best = b; }
    }
  }
  return best;
}

/** Picks the beat phase, polishes tempo and phase by robust regression, then prefers a round tempo. */
function fitGrid(onsets: Onset[], startBpm: number, duration: number): { bpm: number; phase: number } {
  let period = 60 / startBpm;
  let phase = beatPhase(onsets, period);
  for (const width of [0.04, 0.025, 0.015]) {
    const r = regress(onsets, period, phase, width, duration);
    if (!r) break;
    period = r.period;
    phase = r.phase;
  }
  const bpm = 60 / period;
  const middle = duration / 2;
  for (const rounded of [Math.round(bpm), Math.round(bpm * 2) / 2]) {
    if (Math.abs(rounded - bpm) > 0.06) continue;
    // Pivot on the middle of the song, where the fitted phase is most certain.
    const n = Math.round((middle - phase) / period);
    const p = 60 / rounded;
    const pivoted = phase + n * period - n * p;
    if (spread(onsets, p, pivoted) <= spread(onsets, period, phase) * 1.04 + 0.0002) return { bpm: rounded, phase: pivoted };
  }
  return { bpm, phase };
}

/** Lattice offset from the sixteenth harmonic, then the sixteenth that carries the beat accents. */
function beatPhase(onsets: Onset[], period: number): number {
  let best = 0, bestScore = -Infinity;
  const steps = 48;
  const bins = new Float64Array(steps);
  for (const o of onsets) {
    const u = o.time / period - Math.floor(o.time / period);
    // Kicks and full-band hits mark beats; lone hats usually mark off-beats.
    const w = Math.min(1.2, o.strength) * (0.35 + 0.8 * Math.min(1, o.low) + 0.35 * Math.min(1, o.mid) - 0.15 * Math.min(1, o.high));
    bins[Math.floor(u * steps) % steps] += w;
  }
  const near = (i: number) => {
    const at = (k: number) => bins[(i + k + steps) % steps];
    return at(0) + 0.7 * (at(-1) + at(1)) + 0.2 * (at(-2) + at(2));
  };
  for (let i = 0; i < steps; i++) {
    const v = near(i) + 0.45 * near(i + steps / 2) + 0.15 * (near(i + steps / 4) + near(i + (3 * steps) / 4));
    if (v > bestScore) { bestScore = v; best = i; }
  }
  return ((best + 0.5) / steps) * period;
}

function regress(onsets: Onset[], period: number, phase: number, width: number, duration: number) {
  const tick = period / 4;
  const mid = duration / 2;
  let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const o of onsets) {
    const n = Math.round((o.time - phase) / tick);
    const e = o.time - phase - n * tick;
    if (Math.abs(e) > width) continue;
    const u = e / width;
    const w = o.strength * (1 - u * u) ** 2;
    const x = o.time - mid;
    sw += w;
    sx += w * x;
    sy += w * e;
    sxx += w * x * x;
    sxy += w * x * e;
  }
  if (sw < 1) return null;
  const det = sw * sxx - sx * sx;
  const slope = det > 1e-9 && duration > 8 ? (sw * sxy - sx * sy) / det : 0;
  const shift = (sy - slope * sx) / sw;
  const next = period * (1 + slope);
  // The residual line is anchored mid-song; move it back to the phase origin.
  const n = Math.round((mid - phase) / period);
  const pivot = phase + n * period;
  const pivoted = pivot + shift + slope * (pivot - mid);
  return { period: next, phase: pivoted - n * next };
}

/** Robust mean distance from onsets to the nearest sixteenth, in seconds. */
function spread(onsets: Onset[], period: number, phase: number): number {
  const tick = period / 4;
  let sum = 0, weight = 0;
  for (const o of onsets) {
    const u = (o.time - phase) / tick;
    sum += o.strength * Math.min(0.025, Math.abs(u - Math.round(u)) * tick);
    weight += o.strength;
  }
  return weight > 0 ? sum / weight : 0;
}

/** Looks at the grid offset in 10 s windows; a real drift moves it by more than a player would forgive. */
function isSteady(onsets: Onset[], bpm: number, phase: number): boolean {
  const tick = 60 / bpm / 4;
  const end = onsets[onsets.length - 1].time;
  let good = 0, all = 0, clear = 0;
  for (let a = onsets[0].time; a < end || all === 0; a += 5) {
    let re = 0, im = 0, sum = 0, n = 0;
    for (const o of onsets) {
      if (o.time < a || o.time > a + 10) continue;
      n++;
      const u = 2 * Math.PI * ((o.time - phase) / tick);
      re += o.strength * Math.cos(u);
      im += o.strength * Math.sin(u);
      sum += o.strength;
    }
    if (sum < 3) { if (a >= end) break; continue; }
    const r = Math.hypot(re, im) / sum;
    all += sum;
    // Below this, the direction of the mean vector is mostly chance.
    if (r < Math.max(0.12, 2 / Math.sqrt(n))) continue;
    clear += sum;
    const offset = Math.abs((Math.atan2(im, re) / (2 * Math.PI)) * tick);
    if (offset < 0.016) good += sum;
  }
  if (all === 0) return true;
  // Few clear windows means loose, expressive timing: a rigid grid would be wrong there too.
  return clear > 0.35 * all && good > 0.8 * clear;
}

/** Tempo path (Viterbi over local autocorrelation), then Ellis-style beat tracking along it. */
function followBeats(env: Float32Array, centreBpm: number): number[] {
  const states = 61;
  const span = 0.6; // octaves around the global estimate
  const bpms = Array.from({ length: states }, (_, s) => centreBpm * 2 ** (((s / (states - 1)) * 2 - 1) * span));
  const hop = Math.round(FPS * 2), reach = Math.round(FPS * 5);
  const steps = Math.max(1, Math.ceil(env.length / hop));
  const maxLag = Math.ceil((FPS * 60 * 2) / bpms[0]) + 2;
  let score = new Float64Array(states);
  const back: Int32Array[] = [];
  for (let n = 0; n < steps; n++) {
    const from = Math.max(0, n * hop - reach), to = Math.min(env.length, n * hop + reach);
    const ac = autocorrelate(env, from, to, Math.min(maxLag, to - from - 1));
    const next = new Float64Array(states);
    const prev = new Int32Array(states);
    for (let s = 0; s < states; s++) {
      const lag = (FPS * 60) / bpms[s];
      const d = (s - (states - 1) / 2) / (states / 2);
      const local = 0.6 * lagValue(ac, lag) + 0.4 * lagValue(ac, 2 * lag) - 0.12 * d * d;
      let best = -Infinity;
      for (let q = Math.max(0, s - 6); q <= Math.min(states - 1, s + 6); q++) {
        const v = score[q] - 0.03 * (q - s) ** 2;
        if (v > best) { best = v; prev[s] = q; }
      }
      next[s] = best + local;
    }
    score = next;
    back.push(prev);
  }
  const path = new Float64Array(steps);
  let s = score.indexOf(Math.max(...score));
  for (let n = steps - 1; n >= 0; n--) {
    path[n] = (FPS * 60) / bpms[s];
    s = back[n][s];
  }
  const periodAt = (frame: number) => {
    const u = clamp(frame / hop, 0, steps - 1);
    const i = Math.min(steps - 1, Math.floor(u)), j = Math.min(steps - 1, i + 1);
    return path[i] + (path[j] - path[i]) * (u - i);
  };

  const n = env.length;
  const strong = percentile(env.filter((v) => v > 0.1), 0.8) + 1e-6;
  const local = new Float32Array(n);
  for (let i = 2; i < n - 2; i++) {
    local[i] = (env[i] + 0.6 * (env[i - 1] + env[i + 1]) + 0.2 * (env[i - 2] + env[i + 2])) / strong;
  }
  const total = new Float64Array(n);
  const from = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const period = periodAt(i);
    let best = -Infinity, at = -1;
    for (let j = Math.max(0, Math.round(i - 1.6 * period)); j <= i - 0.6 * period; j++) {
      const d = Math.log((i - j) / period);
      const v = total[j] - 60 * d * d;
      if (v > best) { best = v; at = j; }
    }
    total[i] = local[i] + (at >= 0 && best > 0 ? best : 0);
    from[i] = best > 0 ? at : -1;
  }
  let end = n - 1;
  for (let i = Math.max(0, Math.round(n - 1.5 * periodAt(n - 1))); i < n; i++) if (total[i] > total[end]) end = i;
  const frames: number[] = [];
  for (let i = end; i >= 0; i = from[i]) frames.push(i);
  return frames.reverse().map(frameTime);
}

/** Pulls beats toward nearby onsets as a group, so that single late hits do not bend the grid. */
function smoothBeats(raw: number[], onsets: Onset[]): number[] {
  let beats = raw;
  if (beats.length < 4) return beats;
  beats = localLines(beats, 3);
  for (let pass = 0; pass < 2; pass++) {
    const pull = new Float64Array(beats.length), weight = new Float64Array(beats.length);
    let k = 0;
    for (const o of onsets) {
      while (k + 2 < beats.length && beats[k + 1] <= o.time) k++;
      const gap = beats[k + 1] - beats[k];
      const half = Math.round(((o.time - beats[k]) / gap) * 2);
      const e = o.time - (beats[k] + (half * gap) / 2);
      if (half < 0 || half > 2 || Math.abs(e) > 0.05) continue;
      const w = o.strength * (half === 1 ? 0.5 : 1) * (1 - (e / 0.05) ** 2);
      const i = half === 2 ? k + 1 : k;
      pull[i] += w * e;
      weight[i] += w;
    }
    beats = beats.map((t, i) => {
      let p = 0, w = 0.5;
      for (let d = -2; d <= 2; d++) {
        if (i + d < 0 || i + d >= beats.length) continue;
        const g = 1 - Math.abs(d) / 3;
        p += g * pull[i + d];
        w += g * weight[i + d];
      }
      return t + p / w;
    });
    beats = localLines(beats, 2);
  }
  return beats.filter((t, i) => i === 0 || t - beats[i - 1] > 0.1);
}

/** Replaces every beat by the value of a weighted line through its neighbours. */
function localLines(beats: number[], reach: number): number[] {
  return beats.map((t, i) => {
    const r = Math.min(reach, i, beats.length - 1 - i);
    if (r === 0) return t;
    let sum = 0, weight = 0;
    for (let d = -r; d <= r; d++) {
      const w = r + 1 - Math.abs(d);
      sum += w * beats[i + d];
      weight += w;
    }
    return sum / weight;
  });
}

function extend(beats: number[], duration: number): Float64Array {
  if (beats.length < 2) {
    const out: number[] = [];
    for (let t = (beats[0] ?? 0) % 0.5; t <= duration || out.length < 2; t += 0.5) out.push(t);
    return Float64Array.from(out);
  }
  const n = Math.min(8, beats.length - 1);
  const lead = (beats[n] - beats[0]) / n;
  const tail = (beats[beats.length - 1] - beats[beats.length - 1 - n]) / n;
  const before: number[] = [];
  for (let t = beats[0] - lead; t >= 0; t -= lead) before.push(t);
  const out = before.reverse().concat(beats.filter((t) => t >= 0));
  for (let t = out[out.length - 1] + tail; t <= duration; t += tail) out.push(t);
  return Float64Array.from(out);
}

/** Bars usually start with a kick, a chord change and, at section starts, a jump in level. */
function findDownbeat(f: Features, onsets: Onset[], beats: Float64Array): number {
  if (beats.length < 8) return 0;
  const low = new Float64Array(beats.length), hit = new Float64Array(beats.length);
  let k = 0;
  for (const o of onsets) {
    while (k + 1 < beats.length && Math.abs(beats[k + 1] - o.time) <= Math.abs(beats[k] - o.time)) k++;
    if (Math.abs(beats[k] - o.time) > 0.045) continue;
    low[k] = Math.max(low[k], Math.min(1.3, o.low));
    hit[k] = Math.max(hit[k], o.strength);
  }

  const profile = new Float32Array(beats.length * BANDS);
  for (let b = 0; b < beats.length; b++) {
    const from = Math.floor(clamp(frameAt(beats[b]) + 3, 0, f.frames - 1));
    const to = Math.ceil(clamp(frameAt(b + 1 < beats.length ? beats[b + 1] : beats[b] + 0.4), from + 1, f.frames));
    for (let i = from; i < to; i++) for (let q = 0; q < BANDS; q++) profile[b * BANDS + q] += f.mel[i * BANDS + q] / (to - from);
  }
  const change = new Float64Array(beats.length);
  for (let b = 2; b + 1 < beats.length; b++) {
    let sum = 0;
    for (let q = 0; q < BANDS; q++) {
      const before = profile[(b - 1) * BANDS + q] + profile[(b - 2) * BANDS + q];
      const after = profile[b * BANDS + q] + profile[(b + 1) * BANDS + q];
      sum += Math.abs(after - before);
    }
    change[b] = sum;
  }
  const typical = percentile(change, 0.5) + 1e-6;

  const score = [0, 0, 0, 0], count = [0, 0, 0, 0];
  for (let b = 0; b < beats.length; b++) {
    const p = b % 4;
    score[p] += 0.8 * low[b] + 0.4 * hit[b] + 0.9 * Math.min(4, change[b] / typical);
    count[p]++;
  }
  let best = 0;
  for (let p = 1; p < 4; p++) if (score[p] / count[p] > score[best] / count[best] + 1e-9) best = p;
  return best;
}
