import { BANDS, FPS, frameAt, frameTime, type Features, type Onset } from './onsets.ts';
import { clamp, lastAtOrBefore, percentile } from './util.ts';

export interface BeatGrid {
  /** Median tempo. */
  bpm: number;
  /** Seconds, covering the whole song from the first beat >= 0. */
  beats: Float64Array;
  /** Index (0 to 3) of the first downbeat. */
  downbeat: number;
  /** One rigid grid from start to end. */
  steady: boolean;
}

const MIN_BPM = 78;
const MAX_BPM = 195;

export function trackBeats(f: Features, onsets: Onset[], duration: number): BeatGrid {
  if (onsets.length < 6) return finish(f, onsets, rigidBeats(120, onsets[0]?.time ?? 0, 0, duration), true, duration);

  const envelope = sharpen(f.total);
  const pulses = onsets.map((o) => ({ t: o.time, w: pulseWeight(o) }));
  const home = coarseTempo(envelope, onsets, pulses);
  const sections = splitByTempo(envelope, onsets, pulses, home, duration);
  const parts = sections.map((s) => followSection(envelope, onsets, s, duration));
  for (let i = 1; i < parts.length; i++) join(parts[i - 1], parts[i], onsets);
  const beats: number[] = [];
  for (const part of parts) for (const t of part.beats) if (t >= part.from && t < part.to) beats.push(t);
  return finish(f, onsets, beats, parts.length === 1 && parts[0].rigid, duration);
}

function finish(f: Features, onsets: Onset[], found: number[], steady: boolean, duration: number): BeatGrid {
  const beats = extend(found, duration);
  const gaps: number[] = [];
  for (let i = 1; i < beats.length; i++) gaps.push(beats[i] - beats[i - 1]);
  // An even grid has one exact period; the median of its rounded differences does not.
  const gap = steady ? (beats[beats.length - 1] - beats[0]) / (beats.length - 1) : percentile(gaps, 0.5);
  return { bpm: 60 / gap, beats, downbeat: findDownbeat(f, onsets, beats), steady };
}

/** Beats at an even tempo from the first one at or after `from` to the last before `to`. */
function rigidBeats(bpm: number, phase: number, from: number, to: number): number[] {
  const period = 60 / bpm;
  const first = Math.ceil((from - phase) / period - 1e-5);
  const out: number[] = [];
  for (let n = first; phase + n * period <= to || out.length < 2; n++) out.push(Math.max(from, phase + n * period));
  return out;
}

interface Section { from: number; to: number; bpm: number }
interface Part { from: number; to: number; beats: number[]; rigid: boolean }

const STATE_RATIO = 1.012;
const PATH_HOP = 2;
const PATH_REACH = 6;

/**
 * Finds places where the song switches to another tempo. A path through local tempo scores pays a
 * fixed price for a jump, so that a fill or a breakdown does not count as one. Slow drift stays in
 * one section; `followSection` deals with that.
 */
function splitByTempo(env: Float32Array, onsets: Onset[], pulses: Pulse[], home: number, duration: number): Section[] {
  const whole = [{ from: 0, to: duration, bpm: home }];
  if (duration < 40) return whole;
  const bpms: number[] = [];
  for (let b = 66; b < 204; b *= STATE_RATIO) bpms.push(b);
  const n = bpms.length, steps = Math.ceil(duration / PATH_HOP);
  const maxLag = Math.ceil((FPS * 60 * 4) / bpms[0]) + 2;
  let score = new Float64Array(n);
  const back: Int32Array[] = [];
  let lo = 0, hi = 0;
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) * PATH_HOP;
    while (lo < pulses.length && pulses[lo].t < t - PATH_REACH) lo++;
    while (hi < pulses.length && pulses[hi].t < t + PATH_REACH) hi++;
    const local = new Float64Array(n);
    // Too few attacks say nothing about tempo; the path then simply carries on.
    if (hi - lo >= 10) {
      const a = Math.max(0, Math.round((t - PATH_REACH) * FPS)), b = Math.min(env.length, Math.round((t + PATH_REACH) * FPS));
      const ac = autocorrelate(env, a, b, Math.min(maxLag, b - a - 1));
      for (let s = 0; s < n; s++) {
        const lag = (FPS * 60) / bpms[s];
        const period = 0.4 * lagValue(ac, lag) + 0.3 * lagValue(ac, 2 * lag) + 0.3 * lagValue(ac, 4 * lag);
        const freq = bpms[s] / 60;
        const pulse = coherence(pulses, lo, hi, freq) + 0.6 * coherence(pulses, lo, hi, 2 * freq) + 0.25 * coherence(pulses, lo, hi, 4 * freq);
        const d = Math.log2(bpms[s] / home);
        local[s] = pulse + 1.2 * Math.max(0, period) - 0.12 * d * d;
      }
    }
    const next = new Float64Array(n), prev = new Int32Array(n);
    let top = 0;
    for (let s = 1; s < n; s++) if (score[s] > score[top]) top = s;
    for (let s = 0; s < n; s++) {
      let best = score[top] - JUMP_COST, from = top;
      for (let q = Math.max(0, s - 2); q <= Math.min(n - 1, s + 2); q++) {
        const v = score[q] - 0.05 * (q - s) ** 2;
        if (v > best) { best = v; from = q; }
      }
      next[s] = best + local[s];
      prev[s] = from;
    }
    score = next;
    back.push(prev);
  }

  const path = new Int32Array(steps);
  for (let i = steps - 1, s = score.indexOf(Math.max(...score)); i >= 0; i--) {
    path[i] = s;
    s = back[i][s];
  }
  const runs: { from: number; to: number; bpm: number }[] = [];
  for (let a = 0; a < steps;) {
    let b = a + 1;
    while (b < steps && Math.abs(path[b] - path[b - 1]) <= 2) b++;
    let sum = 0;
    for (let i = a; i < b; i++) sum += Math.log(bpms[path[i]]);
    runs.push({ from: a * PATH_HOP, to: Math.min(duration, b * PATH_HOP), bpm: Math.exp(sum / (b - a)) });
    a = b;
  }
  runs[runs.length - 1].to = duration;

  const out: Section[] = [];
  for (const r of runs) {
    // Seen from the home tempo, half, double, 3:2 and 4:3 are the same music in another pattern.
    const ratio = RATIOS.find((q) => Math.abs((r.bpm * q) / home - 1) < 0.025);
    const bpm = ratio ? home : r.bpm;
    const last = out[out.length - 1];
    const known = last && RATIOS.some((q) => Math.abs((bpm * q) / last.bpm - 1) < 0.025);
    if (known || (last && r.to - r.from < MIN_SECTION)) last.to = r.to;
    else out.push({ from: r.from, to: r.to, bpm });
  }
  if (out.length > 1 && out[0].to - out[0].from < MIN_SECTION) {
    out[1].from = 0;
    out.shift();
  }
  if (out.length === 1) return whole;
  for (const s of out) {
    if (s.bpm === home) continue;
    const inside = onsets.filter((o) => o.time >= s.from && o.time < s.to);
    if (inside.length < 10) { s.bpm = home; continue; }
    // The path may sit on a multiple; the level is chosen like for a song of its own.
    const a = Math.round(s.from * FPS), b = Math.min(env.length, Math.round(s.to * FPS));
    const own = coarseTempo(env.subarray(a, b), inside, inside.map((o) => ({ t: o.time, w: pulseWeight(o) })));
    if (RATIOS.some((q) => Math.abs((own * q) / s.bpm - 1) < 0.03)) s.bpm = own;
  }
  return out;
}

const JUMP_COST = 1.6;
const MIN_SECTION = 12;
const RATIOS = [1, 2, 0.5, 1.5, 2 / 3, 4 / 3, 0.75];

/** Finds the beats of one section: an even grid if the music allows it, tracked beats otherwise. */
function followSection(env: Float32Array, onsets: Onset[], s: Section, duration: number): Part {
  const margin = s.from > 0 || s.to < duration ? 1 : 0;
  const inside = margin ? onsets.filter((o) => o.time >= s.from + margin && o.time < s.to - margin) : onsets;
  // Room on both sides, because the exact border is only chosen afterwards.
  const from = Math.max(0, s.from - JOIN_REACH), to = Math.min(duration, s.to + JOIN_REACH);
  if (inside.length < 6) return { ...s, beats: rigidBeats(s.bpm, inside[0]?.time ?? s.from, from, to), rigid: true };
  const pulses = inside.map((o) => ({ t: o.time, w: pulseWeight(o) }));
  const fit = fitGrid(inside, refine(pulses, s.bpm, s.to - s.from), s.from, s.to);
  const even = rigidBeats(fit.bpm, fit.phase, from, to);
  const drift = gridDrift(inside, fit.bpm, fit.phase);
  if (drift.verdict === 'even') return { ...s, beats: even, rigid: true };
  if (drift.verdict === 'bent') return { ...s, beats: bend(even, drift.points), rigid: false };

  const a = Math.round(frameAt(from)), b = Math.min(env.length, Math.round(frameAt(to)));
  const tracked = followBeats(env.subarray(a, b), fit.bpm).map((t) => t + a / FPS);
  return { ...s, beats: smoothBeats(tracked, inside), rigid: false };
}

const JOIN_REACH = 6;

/** Puts the border between two sections where the attacks change over from one grid to the other. */
function join(left: Part, right: Part, onsets: Onset[]): void {
  const near = onsets.filter((o) => Math.abs(o.time - left.to) < JOIN_REACH);
  const fits = (o: Onset, beats: number[]) => {
    const k = clamp(lastAtOrBefore(beats, o.time), 0, beats.length - 2);
    const gap = beats[k + 1] - beats[k];
    const u = (o.time - beats[k]) / gap;
    const e = (tick: number) => Math.abs(u * tick - Math.round(u * tick)) * gap / tick;
    return o.strength * (Math.exp(-((e(1) / 0.02) ** 2)) + 0.6 * Math.exp(-((e(2) / 0.02) ** 2)) + 0.3 * Math.exp(-((e(4) / 0.012) ** 2)));
  };
  let sum = 0, best = 0, at = left.to;
  // Moving the border over an onset hands it from the right grid to the left one.
  const start = near.length ? near[0].time - 0.03 : left.to;
  at = start;
  for (let i = 0; i < near.length; i++) {
    sum += fits(near[i], left.beats) - fits(near[i], right.beats);
    if (sum > best) { best = sum; at = i + 1 < near.length ? near[i + 1].time - 0.03 : near[i].time + 0.03; }
  }
  // Start the new grid on a beat, and never leave two beats closer than half a period.
  const first = right.beats.find((t) => t >= at - 0.02);
  if (first !== undefined) at = first - 0.001;
  const gap = right.beats[1] - right.beats[0];
  const before = left.beats.filter((t) => t < at);
  if (before.length > 1 && at - before[before.length - 1] < 0.5 * gap) left.to = before[before.length - 1] - 0.001;
  else left.to = at;
  right.from = at;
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

/** Length of the mean pulse vector at `freq` over pulses[lo..hi). */
function coherence(pulses: Pulse[], lo: number, hi: number, freq: number): number {
  let re = 0, im = 0, sum = 0;
  for (let i = lo; i < hi; i++) {
    const { t, w } = pulses[i];
    const a = 2 * Math.PI * freq * t;
    re += w * Math.cos(a);
    im += w * Math.sin(a);
    sum += w;
  }
  return sum > 0 ? Math.hypot(re, im) / sum : 0;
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
    const ratio = Math.log2(Math.max(0.1, perBeat) / 2.7) / 1.1;
    // A sparse arrangement says little about the tempo, a crowded beat says a lot.
    const density = ratio < 0 ? 0.5 * ratio : ratio;
    const score = tempoPrior(bpm) * Math.exp(-0.5 * density * density)
      * (pulse + 0.25 * sixteenths + 1.2 * periodicity(bpm));
    if (score > bestScore) { bestScore = score; best = bpm; }
  }
  return best > 2 * SLOWEST && everyOtherBeatIsWeak(onsets, best) ? best / 2 : best;
}

const SLOWEST = 68;

/**
 * Tells 85 BPM with busy sixteenths from real 170 BPM. In fast music kick and snare fill all beats;
 * when they only fall on every second one, that is the beat.
 */
function everyOtherBeatIsWeak(onsets: Onset[], bpm: number): boolean {
  const period = 60 / bpm;
  const body = (o: Onset) => o.strength * (Math.min(1.3, o.low) + Math.min(1.3, o.mid));
  let contrast = 0, weight = 0;
  for (let i = 0; i < onsets.length;) {
    const from = i, end = onsets[i].time + 10;
    while (i < onsets.length && onsets[i].time < end) i++;
    if (i - from < 8) continue;
    // Short windows with a phase of their own, so that neither drift nor breaks matter.
    let phase = 0, fit = -1;
    for (let s = 0; s < 40; s++) {
      let v = 0;
      for (let k = from; k < i; k++) {
        const u = onsets[k].time / period - s / 40;
        v += body(onsets[k]) * Math.max(0, 1 - (Math.abs(u - Math.round(u)) * period) / 0.03);
      }
      if (v > fit) { fit = v; phase = s / 40; }
    }
    const sums = [0, 0];
    for (let k = from; k < i; k++) {
      const u = onsets[k].time / period - phase, n = Math.round(u);
      if (Math.abs(u - n) * period < 0.03) sums[n & 1] += body(onsets[k]);
    }
    contrast += Math.abs(sums[0] - sums[1]);
    weight += sums[0] + sums[1];
  }
  return contrast > 0.36 * weight;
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
function fitGrid(onsets: Onset[], startBpm: number, from: number, to: number): { bpm: number; phase: number } {
  let period = 60 / startBpm;
  let phase = beatPhase(onsets, period);
  const middle = (from + to) / 2, length = to - from;
  for (const width of [0.04, 0.025, 0.015]) {
    const r = regress(onsets, period, phase, width, middle, length);
    if (!r) break;
    period = r.period;
    phase = r.phase;
  }
  const bpm = 60 / period;
  const own = spread(onsets, period, phase);
  for (const rounded of [Math.round(bpm), Math.round(bpm * 2) / 2]) {
    if (Math.abs(rounded - bpm) > 0.06) continue;
    // Pivot on the middle, where the fitted phase is most certain.
    const n = Math.round((middle - phase) / period);
    const p = 60 / rounded;
    const pivoted = phase + n * period - n * p;
    // A hundredth of a BPM is audible after a few minutes, so rounding must not move the ends.
    const slip = (Math.abs(rounded - bpm) / bpm) * (length / 2);
    const slack = slip < 0.004 ? 1.04 * own + 0.0002 : own + 0.00005;
    if (spread(onsets, p, pivoted) <= slack) return { bpm: rounded, phase: pivoted };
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

function regress(onsets: Onset[], period: number, phase: number, width: number, mid: number, length: number) {
  const tick = period / 4;
  let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const o of onsets) {
    const n = Math.round((o.time - phase) / tick);
    const e = o.time - phase - n * tick;
    if (Math.abs(e) > width) continue;
    const u = e / width;
    const w = o.strength * levelWeight(n) * (1 - u * u) ** 2;
    const x = o.time - mid;
    sw += w;
    sx += w * x;
    sy += w * e;
    sxx += w * x * x;
    sxy += w * x * e;
  }
  if (sw < 1) return null;
  const det = sw * sxx - sx * sx;
  const slope = det > 1e-9 && length > 8 ? (sw * sxy - sx * sy) / det : 0;
  const shift = (sy - slope * sx) / sw;
  const next = period * (1 + slope);
  // The residual line is anchored in the middle; move it back to the phase origin.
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

interface Drift {
  /** Even: a rigid grid is right. Bent: it only leans a little. Lost: beats have to be tracked. */
  verdict: 'even' | 'bent' | 'lost';
  points: { t: number; offset: number; weight: number }[];
}

/** How much an attack on sixteenth `n` says about the grid: swung sixteenths sit late on purpose. */
function levelWeight(n: number): number {
  return n % 4 === 0 ? 1 : n % 2 === 0 ? 0.6 : 0.2;
}

/** Shift that brings the most attacks onto the grid. A mode, not a mean, so swing and fills do not pull. */
function windowOffset(onsets: Onset[], from: number, to: number, tick: number, phase: number): number {
  const bins = new Float64Array(61); // -30 to 30 ms
  for (const o of onsets) {
    if (o.time < from || o.time > to) continue;
    const n = Math.round((o.time - phase) / tick);
    const e = (o.time - phase - n * tick) * 1000;
    const w = o.strength * levelWeight(n);
    for (let k = Math.max(0, Math.ceil(e + 10)); k <= Math.min(60, Math.floor(e + 50)); k++) bins[k] += w * Math.exp(-(((k - 30 - e) / 8) ** 2));
  }
  let top = 30;
  for (let k = 0; k < 61; k++) if (bins[k] > bins[top]) top = k;
  return (top - 30) / 1000;
}

/** Looks at the offset between attacks and the grid in 10 s windows. */
function gridDrift(onsets: Onset[], bpm: number, phase: number): Drift {
  const tick = 60 / bpm / 4;
  const end = onsets[onsets.length - 1].time;
  let good = 0, tight = 0, all = 0, clear = 0;
  const points: Drift['points'] = [];
  for (let a = onsets[0].time; a < end || all === 0; a += 2.5) {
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
    if (Math.abs((Math.atan2(im, re) / (2 * Math.PI)) * tick) < 0.016) good += sum;
    const offset = windowOffset(onsets, a, a + 10, tick, phase);
    points.push({ t: a + 5, offset, weight: r * sum });
    if (Math.abs(offset) < 0.005) tight += sum;
  }
  if (all === 0) return { verdict: 'even', points };
  // Few clear windows means loose, expressive timing: a rigid grid would be wrong there too.
  const verdict = clear <= 0.35 * all || good <= 0.8 * clear ? 'lost' : tight >= 0.85 * clear ? 'even' : 'bent';
  return { verdict, points };
}

/** Moves every beat by the locally measured offset, smoothed over neighbouring windows. */
function bend(beats: number[], points: Drift['points']): number[] {
  return beats.map((t) => {
    let sum = 0, weight = 0;
    for (const p of points) {
      const d = (p.t - t) / 6;
      if (Math.abs(p.offset) > 0.03 || Math.abs(d) > 4) continue;
      const w = p.weight * Math.exp(-d * d) + 1e-6 * p.weight;
      sum += w * p.offset;
      weight += w;
    }
    return weight > 0 ? t + sum / weight : t;
  });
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

/** Bars start with a kick, a chord change and, at section starts, a new sound; the snare sits on two and four. */
function findDownbeat(f: Features, onsets: Onset[], beats: Float64Array): number {
  if (beats.length < 8) return 0;
  const low = new Float64Array(beats.length), hit = new Float64Array(beats.length), snare = new Float64Array(beats.length);
  let k = 0;
  for (const o of onsets) {
    while (k + 1 < beats.length && Math.abs(beats[k + 1] - o.time) <= Math.abs(beats[k] - o.time)) k++;
    if (Math.abs(beats[k] - o.time) > 0.045) continue;
    low[k] = Math.max(low[k], Math.min(1.3, o.low));
    hit[k] = Math.max(hit[k], o.strength);
    snare[k] = Math.max(snare[k], Math.min(1.3, o.mid) + Math.min(1.3, o.high) - Math.min(1.3, o.low));
  }

  const profile = new Float32Array(beats.length * BANDS);
  for (let b = 0; b < beats.length; b++) {
    const from = Math.floor(clamp(frameAt(beats[b]) + 3, 0, f.frames - 1));
    const to = Math.ceil(clamp(frameAt(b + 1 < beats.length ? beats[b + 1] : beats[b] + 0.4), from + 1, f.frames));
    for (let i = from; i < to; i++) for (let q = 0; q < BANDS; q++) profile[b * BANDS + q] += f.mel[i * BANDS + q] / (to - from);
  }
  const chord = changeAt(profile, beats.length, 2), section = changeAt(profile, beats.length, 8);
  const score = [0, 0, 0, 0];
  const add = (values: Float64Array, weight: number, shift = 0) => {
    const sum = [0, 0, 0, 0], count = [0, 0, 0, 0];
    values.forEach((v, b) => { sum[(b + shift) % 4] += v; count[(b + shift) % 4]++; });
    for (let p = 0; p < 4; p++) score[p] += (weight * sum[p]) / Math.max(1, count[p]);
  };
  add(low, 0.8);
  add(hit, 0.4);
  add(chord, 0.9);
  add(section, 0.8);
  // A snare one or three beats later speaks for this beat.
  add(snare, 0.35, 3);
  add(snare, 0.35, 1);
  let best = 0;
  for (let p = 1; p < 4; p++) if (score[p] > score[best] + 1e-9) best = p;
  return best;
}

/** How much the sound of the `reach` beats from each beat on differs from those before it; 1 is typical. */
function changeAt(profile: Float32Array, count: number, reach: number): Float64Array {
  const sums = new Float64Array((count + 1) * BANDS);
  for (let b = 0; b < count; b++) {
    for (let q = 0; q < BANDS; q++) sums[(b + 1) * BANDS + q] = sums[b * BANDS + q] + profile[b * BANDS + q];
  }
  const out = new Float64Array(count);
  for (let b = reach; b + reach <= count; b++) {
    for (let q = 0; q < BANDS; q++) {
      out[b] += Math.abs(sums[(b + reach) * BANDS + q] - 2 * sums[b * BANDS + q] + sums[(b - reach) * BANDS + q]);
    }
  }
  const typical = percentile(out, 0.5) + 1e-6;
  // Where two of these compete only the peak counts; its neighbours are shadows of it.
  return out.map((v, b) => {
    if (reach > 2) for (let d = -3; d <= 3; d++) if ((out[b + d] ?? 0) > v) return 0;
    return Math.min(4, v / typical);
  });
}

