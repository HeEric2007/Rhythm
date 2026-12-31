import { AttackFinder } from './attacks.ts';
import { RealFFT, hann } from './fft.ts';
import { clamp, percentile } from './util.ts';

export const ANALYSIS_RATE = 22050;
export const HOP = 128;
export const WINDOW = 1024;
export const FPS = ANALYSIS_RATE / HOP;
export const BANDS = 40;

/** A spectral-flux peak appears this long after the attack; measured on synthetic attacks. */
const LATENCY = 0.018;
/** Extra delay of an attack that is fully masked by sound already playing in the same bands. */
const MASKED_LATENCY = 0.009;
const LAG = 3;

export interface Features {
  frames: number;
  /** Log-compressed mel spectrogram, frames x BANDS. */
  mel: Float32Array;
  /** Mel magnitude before compression, normalised so that loud content is around 1. */
  mag: Float32Array;
  /** Spectral flux envelopes, each scaled so that a typical strong hit is about 1. */
  low: Float32Array;
  mid: Float32Array;
  high: Float32Array;
  total: Float32Array;
  /** Loudness per frame, dB relative to the loudest passage. */
  loudness: Float32Array;
}

export interface Onset {
  /** Seconds. */
  time: number;
  /** Relative to the hits around it: 1 is a strong hit for this part of the song. */
  strength: number;
  /** LEAST_HEARD (only the spectrum moved) to 1 (a plain attack); already part of `strength`. */
  heard: number;
  /** Absolute novelty, comparable across the song. */
  raw: number;
  low: number;
  mid: number;
  high: number;
  /** Dominant new pitch as a fractional MIDI number, or the flux centroid when unpitched. */
  pitch: number;
  /** 0 (noise or drums) to 1 (clear tone). */
  tonal: number;
  /** Seconds the newly started sound keeps ringing. */
  sustain: number;
}

const melOf = (hz: number) => 2595 * Math.log10(1 + hz / 700);
const hzOf = (mel: number) => 700 * (10 ** (mel / 2595) - 1);
const MEL_LO = melOf(30);
const MEL_STEP = (melOf(10500) - MEL_LO) / (BANDS + 1);
const centreHz = Array.from({ length: BANDS }, (_, b) => hzOf(MEL_LO + (b + 1) * MEL_STEP));
const LOW_END = centreHz.findIndex((hz) => hz > 190);
const HIGH_START = centreHz.findIndex((hz) => hz > 4800);

export function frameTime(frame: number): number {
  return (frame * HOP) / ANALYSIS_RATE - LATENCY;
}
export function frameAt(time: number): number {
  return (time + LATENCY) * FPS;
}

function melFilters(fft: RealFFT) {
  const starts = new Int32Array(BANDS);
  const weights: Float32Array[] = [];
  const binHz = ANALYSIS_RATE / fft.size;
  for (let b = 0; b < BANDS; b++) {
    const lo = hzOf(MEL_LO + b * MEL_STEP), mid = centreHz[b], hi = hzOf(MEL_LO + (b + 2) * MEL_STEP);
    const first = Math.ceil(lo / binHz), last = Math.min(fft.bins - 1, Math.floor(hi / binHz));
    const w = new Float32Array(last - first + 1);
    for (let k = first; k <= last; k++) {
      const hz = k * binHz;
      w[k - first] = Math.max(0, hz < mid ? (hz - lo) / (mid - lo) : (hi - hz) / (hi - mid));
    }
    starts[b] = first;
    weights.push(w);
  }
  return { starts, weights };
}

/** `x` must be mono at ANALYSIS_RATE. Frame i covers the WINDOW samples ending at i * HOP. */
export function extractFeatures(x: Float32Array, onProgress?: (ratio: number) => void): Features {
  const fft = new RealFFT(WINDOW);
  const win = hann(WINDOW);
  const { starts, weights } = melFilters(fft);
  const frames = Math.ceil((x.length + WINDOW / 2) / HOP) + 1;
  const buf = new Float32Array(WINDOW);
  const power = new Float32Array(fft.bins);
  const mag = new Float32Array(frames * BANDS);
  const loud = new Float32Array(frames);

  for (let i = 0; i < frames; i++) {
    const start = i * HOP - WINDOW;
    if (start >= 0 && start + WINDOW <= x.length) {
      for (let k = 0; k < WINDOW; k++) buf[k] = x[start + k] * win[k];
    } else {
      for (let k = 0; k < WINDOW; k++) {
        const at = start + k;
        buf[k] = at >= 0 && at < x.length ? x[at] * win[k] : 0;
      }
    }
    fft.power(buf, power);
    let sum = 0;
    for (let b = 0; b < BANDS; b++) {
      const w = weights[b], s = starts[b];
      let e = 0;
      for (let k = 0; k < w.length; k++) e += w[k] * power[s + k];
      mag[i * BANDS + b] = Math.sqrt(e);
      sum += e;
    }
    loud[i] = sum;
    if (onProgress && (i & 4095) === 0) onProgress((i / frames) * 0.8);
  }

  // Normalising by a high percentile keeps the compression identical for quiet and loud masters.
  // The peak keeps sparse recordings from being scaled by their background noise.
  let loudest = 0;
  for (let i = 0; i < mag.length; i++) if (mag[i] > loudest) loudest = mag[i];
  const ref = Math.max(percentile(sample(mag, 40000), 0.98), loudest * 0.15, 1e-3);
  const mel = new Float32Array(mag.length);
  for (let i = 0; i < mag.length; i++) {
    mag[i] /= ref;
    mel[i] = Math.log1p(60 * mag[i]);
  }
  const loudRef = Math.max(percentile(sample(loud, 40000), 0.95), 1e-6);
  for (let i = 0; i < frames; i++) loud[i] = 10 * Math.log10(loud[i] / loudRef + 1e-9);

  const low = new Float32Array(frames), mid = new Float32Array(frames), high = new Float32Array(frames);
  for (let i = 1; i < frames; i++) {
    const cur = i * BANDS, prev = Math.max(0, i - LAG) * BANDS;
    for (let b = 0; b < BANDS; b++) {
      // Taking the loudest neighbour of the earlier frame hides vibrato and slides.
      let before = mel[prev + b];
      if (b > 0 && mel[prev + b - 1] > before) before = mel[prev + b - 1];
      if (b + 1 < BANDS && mel[prev + b + 1] > before) before = mel[prev + b + 1];
      const d = mel[cur + b] - before;
      if (d <= 0) continue;
      if (b < LOW_END) low[i] += d;
      else if (b < HIGH_START) mid[i] += d;
      else high[i] += d;
    }
  }
  const total = new Float32Array(frames);
  const parts: [Float32Array, number, number][] = [
    [low, LOW_END, 1], [mid, HIGH_START - LOW_END, 1.1], [high, BANDS - HIGH_START, 0.6],
  ];
  for (const [env, count, weight] of parts) {
    // The floor stops an almost empty band from having its noise blown up.
    const scale = 1 / Math.max(percentile(localMaxima(env), 0.9), count * 0.35);
    for (let i = 0; i < frames; i++) {
      env[i] *= scale;
      total[i] += weight * env[i];
    }
  }
  onProgress?.(0.9);
  return { frames, mel, mag, low, mid, high, total, loudness: loud };
}

function sample(x: Float32Array, max: number): Float32Array {
  // Coprime with BANDS, so every band is visited.
  let step = Math.max(1, Math.floor(x.length / max));
  while (step > 1 && (step % 2 === 0 || step % 5 === 0)) step--;
  const out = new Float32Array(Math.ceil(x.length / step));
  for (let i = 0; i < out.length; i++) out[i] = x[i * step];
  return out;
}

function localMaxima(env: Float32Array): number[] {
  const out: number[] = [];
  const R = 12;
  for (let i = 0; i < env.length; i++) {
    const v = env[i];
    if (v < 0.05) continue;
    let top = true;
    for (let j = Math.max(0, i - R); j <= i + R && j < env.length; j++) if (env[j] > v) { top = false; break; }
    if (top) out.push(v);
  }
  return out;
}

const PEAK_RADIUS = 4;
const MIN_GAP_FRAMES = 6;
const SILENCE_DB = -48;
/** How far the exact attack may be from the spectral estimate, seconds. */
const SEARCH = 0.014;
/** Weight left to a change without any attack. Lower gives fewer ghost notes but a thinner chart. */
const LEAST_HEARD = 0.55;
/** dB; attacks above this are heard even in a busy mix. */
const CLEAR_RISE = 4;

export function detectOnsets(x: Float32Array, f: Features): Onset[] {
  const { total, frames, loudness } = f;
  const prefix = new Float64Array(frames + 1);
  for (let i = 0; i < frames; i++) prefix[i + 1] = prefix[i] + total[i];

  const peaks: { at: number; frame: number; value: number }[] = [];
  for (let i = 1; i < frames - 1; i++) {
    const v = total[i];
    if (v < 0.12) continue;
    let top = true;
    for (let j = Math.max(0, i - PEAK_RADIUS); j <= i + PEAK_RADIUS && j < frames; j++) {
      if (total[j] > v || (total[j] === v && j < i)) { top = false; break; }
    }
    if (!top) continue;
    const a = Math.max(0, i - 18), b = Math.min(frames, i + 13);
    const mean = (prefix[b] - prefix[a]) / (b - a);
    if (v < mean * 1.35 + 0.07) continue;
    if (loudness[Math.min(frames - 1, i + 2)] < SILENCE_DB) continue;
    const l = total[i - 1], r = total[i + 1];
    const curve = l - 2 * v + r;
    const at = i + (curve < 0 ? clamp((0.5 * (l - r)) / curve, -0.5, 0.5) : 0);
    const last = peaks[peaks.length - 1];
    if (last && i - last.frame < MIN_GAP_FRAMES) {
      if (v > last.value) peaks[peaks.length - 1] = { at, frame: i, value: v };
    } else peaks.push({ at, frame: i, value: v });
  }

  const finder = new AttackFinder(x, ANALYSIS_RATE);
  const attacks = peaks.map((p) => {
    const rough = Math.max(0, frameTime(p.at) - MASKED_LATENCY * maskingAt(f, p.frame));
    const { time, rise } = finder.near(rough, SEARCH);
    // Without a clear jump in the waveform the spectrogram is the better witness.
    // The two rarely differ by much, so a far jump is more likely another sound.
    const far = Math.abs(time - rough);
    const trust = clamp((rise - 2) / 4, 0, 1) * (1 - clamp((far - 0.008) / 0.008, 0, 1));
    return { time: rough + trust * (time - rough), rise };
  });
  // Bowed or sung music has softer attacks throughout; judge every hit by what the song offers.
  const clear = clamp(0.6 * percentile(attacks.map((a) => a.rise), 0.75), 1, CLEAR_RISE);

  const reference = localReference(peaks);
  const pitches = new PitchFinder(x);
  return peaks.flatMap((p, n) => {
    // A change that cannot be heard as an attack should not become a note.
    const heard = clamp(attacks[n].rise / clear, LEAST_HEARD, 1);
    if (p.value < reference[n] * 0.16) return [];
    const { time } = attacks[n];
    const at = (env: Float32Array) => Math.max(env[p.frame - 1], env[p.frame], env[Math.min(frames - 1, p.frame + 1)]);
    const pitch = pitches.find(time);
    return {
      time,
      strength: clamp((heard * p.value) / reference[n], 0, 1.5),
      heard,
      raw: p.value,
      low: at(f.low),
      mid: at(f.mid),
      high: at(f.high),
      pitch: pitch.tonal > 0.25 ? pitch.midi : fluxCentroid(f, p.frame),
      tonal: pitch.tonal,
      sustain: sustainOf(f, p.frame),
    };
  });
}

/** 0 when an attack comes out of silence, towards 1 when its bands were already loud. */
function maskingAt(f: Features, frame: number): number {
  const pre = Math.max(0, frame - 7) * BANDS, post = Math.min(f.frames - 1, frame + 3) * BANDS;
  let before = 0, after = 1e-6;
  for (let b = 0; b < BANDS; b++) {
    const rise = Math.max(0, f.mel[post + b] - f.mel[pre + b]);
    before += rise * f.mel[pre + b];
    after += rise * f.mel[post + b];
  }
  return before / after;
}

/** What counts as a strong hit nearby: the 85th percentile of peaks within 5 s, with a global floor. */
function localReference(peaks: { frame: number; value: number }[]): Float32Array {
  const out = new Float32Array(peaks.length);
  const floor = 0.4 * percentile(peaks.map((p) => p.value), 0.9);
  const reach = 5 * FPS;
  let a = 0, b = 0;
  for (let i = 0; i < peaks.length; i++) {
    while (peaks[i].frame - peaks[a].frame > reach) a++;
    while (b < peaks.length && peaks[b].frame - peaks[i].frame <= reach) b++;
    const near: number[] = [];
    for (let j = a; j < b; j++) near.push(peaks[j].value);
    out[i] = Math.max(floor, percentile(near, 0.85), 1e-6);
  }
  return out;
}

function fluxCentroid(f: Features, frame: number): number {
  const cur = frame * BANDS, prev = Math.max(0, frame - LAG) * BANDS;
  let sum = 0, weight = 0;
  for (let b = 0; b < BANDS; b++) {
    const d = f.mel[cur + b] - f.mel[prev + b];
    if (d <= 0) continue;
    sum += d * d * b;
    weight += d * d;
  }
  // Mapped onto a MIDI-like scale so that both kinds of contour can be compared.
  return weight > 0 ? 36 + (sum / weight / BANDS) * 60 : 60;
}

/**
 * Follows only the bands that the onset itself raised. They must hold their level;
 * short dips are forgiven because side-chain compression makes held pads pump.
 */
function sustainOf(f: Features, frame: number): number {
  const { mag, mel, frames } = f;
  const from = frame + 5, to = frame + 12;
  if (to >= frames) return 0;
  const lo = LOW_END, hi = HIGH_START;
  const w = new Float32Array(BANDS);
  let gained = 0, level = 0;
  for (let b = lo; b < hi; b++) {
    let post = 0, pre = 0;
    for (let i = from; i < to; i++) post += mag[i * BANDS + b];
    for (let i = Math.max(0, frame - 12); i < Math.max(1, frame - 5); i++) pre += mag[i * BANDS + b];
    const d = (post - pre) / (to - from);
    level += post / (to - from);
    if (d > 0.01) { w[b] = d; gained += d; }
  }
  if (gained < 0.02 || gained < 0.22 * level) return 0;

  let ref = 0;
  for (let b = lo; b < hi; b++) {
    if (w[b] === 0) continue;
    w[b] /= gained;
    let post = 0;
    for (let i = from; i < to; i++) post += mag[i * BANDS + b];
    ref += (w[b] * post) / (to - from);
  }
  const limit = Math.min(frames, frame + Math.round(5 * FPS));
  let smooth = ref, held = to, slow = ref;
  for (let i = to; i < limit; i++) {
    let e = 0, rise = 0;
    const cur = i * BANDS, prev = (i - LAG) * BANDS;
    for (let b = lo; b < hi; b++) {
      if (w[b] === 0) continue;
      e += w[b] * mag[cur + b];
      rise += w[b] * (mel[cur + b] - mel[prev + b]);
    }
    smooth += (e - smooth) * 0.35;
    slow += (e - slow) * 0.06;
    // The same bands jumping again means the sound was struck again rather than held.
    if (rise > 0.5 && e > 1.35 * slow) break;
    if (smooth > 0.5 * ref) held = i;
    else if (i - held > 16) break;
  }
  return Math.max(0, (held - frame) / FPS);
}

/** Harmonic-sum salience on the spectrum that appeared at an onset. */
class PitchFinder {
  private readonly x: Float32Array;
  private readonly fft = new RealFFT(2048);
  private readonly win = hann(2048);
  private readonly buf = new Float32Array(2048);
  private readonly before = new Float32Array(this.fft.bins);
  private readonly after = new Float32Array(this.fft.bins);
  private static readonly LOWEST = 50;
  private static readonly STEPS = 96; // half semitones, MIDI 50 to 98

  constructor(x: Float32Array) {
    this.x = x;
  }

  private spectrum(start: number, out: Float32Array): void {
    const { x, buf, win } = this;
    for (let k = 0; k < 2048; k++) {
      const at = start + k;
      buf[k] = at >= 0 && at < x.length ? x[at] * win[k] : 0;
    }
    this.fft.power(buf, out);
    for (let k = 0; k < out.length; k++) out[k] = Math.sqrt(out[k]);
  }

  find(time: number): { midi: number; tonal: number } {
    const at = Math.round(time * ANALYSIS_RATE);
    const { before, after } = this;
    this.spectrum(at - 2048, before);
    this.spectrum(at + 160, after);
    let peak = 0;
    for (let k = 8; k < 600; k++) {
      // Compressed, so one loud partial does not decide alone.
      after[k] = Math.sqrt(Math.max(0, after[k] - 0.9 * before[k]));
      if (after[k] > peak) peak = after[k];
    }
    if (peak <= 1e-3) return { midi: 60, tonal: 0 };
    const binHz = ANALYSIS_RATE / 2048;
    let best = 0, bestAt = 0, sum = 0;
    for (let s = 0; s < PitchFinder.STEPS; s++) {
      const hz = 440 * 2 ** ((PitchFinder.LOWEST + s / 2 - 69) / 12);
      let v = 0, weight = 1;
      for (let h = 1; h <= 5; h++, weight *= 0.75) {
        const bin = (hz * h) / binHz;
        const i = Math.floor(bin);
        if (i + 1 >= 600) break;
        const frac = bin - i;
        v += weight * (after[i] * (1 - frac) + after[i + 1] * frac);
      }
      sum += v;
      if (v > best) { best = v; bestAt = s; }
    }
    const ratio = best / (sum / PitchFinder.STEPS + 1e-9);
    return { midi: PitchFinder.LOWEST + bestAt / 2, tonal: clamp((ratio - 1.6) / 1.6, 0, 1) };
  }
}
