/**
 * Plays music slower or faster at the same pitch. The sound is taken apart first, because its two halves
 * want opposite treatment: what rings goes through a phase vocoder, what hits is copied in short pieces
 * with every hit left whole and put exactly where the beat expects it. (After Driedger, Müller and Ewert,
 * "Improving time-scale modification of music signals using harmonic-percussive separation", 2014.)
 */

/** In place, for two real signals at a time: one in `re`, one in `im`. Never allocates. */
class FFT {
  readonly size: number;
  private readonly flip: Uint32Array;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;

  constructor(size: number) {
    this.size = size;
    const bits = Math.log2(size);
    this.flip = Uint32Array.from({ length: size }, (_, i) => {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      return r;
    });
    // The factors of every pass side by side: those for blocks of 2m start at m.
    this.cos = new Float64Array(size);
    this.sin = new Float64Array(size);
    for (let m = 1; m < size; m *= 2) {
      for (let k = 0; k < m; k++) {
        this.cos[m + k] = Math.cos((Math.PI * k) / m);
        this.sin[m + k] = -Math.sin((Math.PI * k) / m);
      }
    }
  }

  /** Swap the arguments for the inverse (not divided by the size). */
  run(re: Float64Array, im: Float64Array): void {
    const { size, flip, cos, sin } = this;
    for (let i = 0; i < size; i++) {
      const j = flip[i];
      if (j <= i) continue;
      const a = re[i];
      re[i] = re[j];
      re[j] = a;
      const b = im[i];
      im[i] = im[j];
      im[j] = b;
    }
    for (let i = 0; i < size; i += 4) {
      const ar = re[i] + re[i + 1];
      const ai = im[i] + im[i + 1];
      const br = re[i] - re[i + 1];
      const bi = im[i] - im[i + 1];
      const cr = re[i + 2] + re[i + 3];
      const ci = im[i + 2] + im[i + 3];
      const dr = re[i + 2] - re[i + 3];
      const di = im[i + 2] - im[i + 3];
      re[i] = ar + cr;
      im[i] = ai + ci;
      re[i + 2] = ar - cr;
      im[i + 2] = ai - ci;
      re[i + 1] = br + di;
      im[i + 1] = bi - dr;
      re[i + 3] = br - di;
      im[i + 3] = bi + dr;
    }
    let m = 4;
    // Two passes at a time: half the trips through memory.
    for (; m * 4 <= size; m *= 4) {
      for (let start = 0; start < size; start += 4 * m) {
        for (let k = 0; k < m; k++) {
          const a = start + k;
          const b = a + m;
          const c = b + m;
          const d = c + m;
          const ur = cos[m + k];
          const ui = sin[m + k];
          const vr = cos[2 * m + k];
          const vi = sin[2 * m + k];
          const br = re[b] * ur - im[b] * ui;
          const bi = re[b] * ui + im[b] * ur;
          const er = re[d] * ur - im[d] * ui;
          const ei = re[d] * ui + im[d] * ur;
          const cr = re[c] + er;
          const ci = im[c] + ei;
          const dr = re[c] - er;
          const di = im[c] - ei;
          const pr = cr * vr - ci * vi;
          const pi = cr * vi + ci * vr;
          // A quarter turn further on.
          const qr = dr * vi + di * vr;
          const qi = di * vi - dr * vr;
          const ar = re[a] + br;
          const ai = im[a] + bi;
          const sr = re[a] - br;
          const si = im[a] - bi;
          re[a] = ar + pr;
          im[a] = ai + pi;
          re[c] = ar - pr;
          im[c] = ai - pi;
          re[b] = sr + qr;
          im[b] = si + qi;
          re[d] = sr - qr;
          im[d] = si - qi;
        }
      }
    }
    if (m < size) {
      for (let p = 0; p < m; p++) {
        const q = p + m;
        const tr = re[q] * cos[m + p] - im[q] * sin[m + p];
        const ti = re[q] * sin[m + p] + im[q] * cos[m + p];
        re[q] = re[p] - tr;
        im[q] = im[p] - ti;
        re[p] += tr;
        im[p] += ti;
      }
    }
  }
}

const hann = (size: number): Float64Array => Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));

type Stereo = [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];

/** Frames and bins looked at on each side to tell a tone (long) from a hit (wide). */
const REACH = 5;
const SPAN = 2 * REACH + 1;

/** Replaces `value` by `fresh` in a sorted stretch of `SPAN` numbers. */
function slide(sorted: Float32Array, at: number, value: number, fresh: number): void {
  let i = at;
  while (sorted[i] !== value) i++;
  for (; i > at && sorted[i - 1] > fresh; i--) sorted[i] = sorted[i - 1];
  for (; i < at + SPAN - 1 && sorted[i + 1] < fresh; i++) sorted[i] = sorted[i + 1];
  sorted[i] = fresh;
}

/** The part of the sound that rings. What is missing from the original is the part that hits. */
function ringing(input: Stereo, size: number, report: (done: number) => void): Stereo {
  const hop = size / 4;
  const length = input[0].length;
  const out: Stereo = [new Float32Array(length), new Float32Array(length)];
  const fft = new FFT(size);
  const window = hann(size);
  const bins = size / 2 + 1;
  // Hann twice at a quarter of its size adds up to 1.5.
  const gain = 1 / (1.5 * size);
  // Spectra and loudness of the last frames; the one that is finished lies REACH frames back.
  const re = Array.from({ length: SPAN }, () => new Float64Array(size));
  const im = Array.from({ length: SPAN }, () => new Float64Array(size));
  const power = Array.from({ length: SPAN }, () => new Float32Array(bins));
  const long = new Float32Array(bins * SPAN);
  const wide = new Float32Array(SPAN);
  const frames = Math.ceil(length / hop) + 3;
  const [left, right] = input;

  for (let f = 0; f < frames + REACH; f++) {
    const slot = f % SPAN;
    const r = re[slot];
    const i = im[slot];
    const start = (f - 3) * hop;
    for (let k = 0; k < size; k++) {
      const at = start + k;
      const inside = at >= 0 && at < length;
      r[k] = inside ? left[at] * window[k] : 0;
      i[k] = inside ? right[at] * window[k] : 0;
    }
    fft.run(r, i);
    const p = power[slot];
    for (let k = 0; k < bins; k++) {
      const m = (size - k) % size;
      const fresh = r[k] * r[k] + i[k] * i[k] + r[m] * r[m] + i[m] * i[m];
      slide(long, k * SPAN, p[k], Math.fround(fresh));
      p[k] = fresh;
    }

    const now = f - REACH;
    if (now < 0) continue;
    const mid = (slot + SPAN - REACH) % SPAN;
    const pr = re[mid];
    const pi = im[mid];
    const q = power[mid];
    for (let k = 0; k < SPAN; k++) wide[k] = q[Math.abs(k - REACH)];
    wide.sort();
    for (let k = 0; k < bins; k++) {
      // Louder than its neighbours in pitch, compared with its neighbours in time: a tone.
      if (long[k * SPAN + REACH] < wide[REACH]) {
        pr[k] = 0;
        pi[k] = 0;
        const m = (size - k) % size;
        pr[m] = 0;
        pi[m] = 0;
      }
      if (k < bins - 1) slide(wide, 0, q[Math.abs(k - REACH)], q[Math.min(bins - 1, k + REACH + 1)]);
    }
    fft.run(pi, pr);
    const to = (now - 3) * hop;
    for (let k = Math.max(0, -to); k < size && to + k < length; k++) {
      out[0][to + k] += pr[k] * window[k] * gain;
      out[1][to + k] += pi[k] * window[k] * gain;
    }
    if ((f & 255) === 0) report(f / frames);
  }
  return out;
}

const TAU = 2 * Math.PI;

/** Phase vocoder with locked phases: every peak in the spectrum turns its surroundings with it. */
function stretchRinging(input: Stereo, out: Stereo, rate: number, size: number, report: (done: number) => void): void {
  const hop = size / 4;
  const length = input[0].length;
  const outLength = out[0].length;
  const fft = new FFT(size);
  const window = hann(size);
  const gain = 1 / (1.5 * size);
  const half = size / 2;
  let re = new Float64Array(size);
  let im = new Float64Array(size);
  let lastRe = new Float64Array(size);
  let lastIm = new Float64Array(size);
  const loud = new Float64Array(half + 1);
  /** How far each bin has been turned away from its phase in the recording. */
  const turn = new Float64Array(half + 1);
  const peaks = new Int32Array(half + 1);
  const turns = new Float64Array(half + 1);
  const [left, right] = input;
  const frames = Math.ceil(outLength / hop) + 3;
  let before = 0;

  for (let f = 0; f < frames; f++) {
    const to = (f - 3) * hop;
    // The middle of a frame is what has to be on time.
    const from = Math.round((to + half) * rate) - half;
    const step = from - before;
    before = from;
    for (let k = 0; k < size; k++) {
      const at = from + k;
      const inside = at >= 0 && at < length;
      re[k] = inside ? left[at] * window[k] : 0;
      im[k] = inside ? right[at] * window[k] : 0;
    }
    fft.run(re, im);

    for (let k = 1; k < half; k++) {
      const m = size - k;
      loud[k] = re[k] * re[k] + im[k] * im[k] + re[m] * re[m] + im[m] * im[m];
    }
    let count = 0;
    for (let k = 2; k < half - 2; k++) {
      const v = loud[k];
      if (v > loud[k - 1] && v > loud[k - 2] && v >= loud[k + 1] && v >= loud[k + 2]) peaks[count++] = k;
    }
    for (let n = 0; n < count; n++) {
      const k = peaks[n];
      const m = size - k;
      // The louder channel leads; both are turned alike, which keeps every sound in its place.
      const lr = re[k] + re[m];
      const li = im[k] - im[m];
      const rr = im[k] + im[m];
      const ri = re[m] - re[k];
      const useLeft = lr * lr + li * li >= rr * rr + ri * ri;
      const now = useLeft ? Math.atan2(li, lr) : Math.atan2(ri, rr);
      const was = useLeft
        ? Math.atan2(lastIm[k] - lastIm[m], lastRe[k] + lastRe[m])
        : Math.atan2(lastRe[m] - lastRe[k], lastIm[k] + lastIm[m]);
      const expected = (TAU * k * step) / size;
      let off = now - was - expected;
      off -= TAU * Math.round(off / TAU);
      // Phase it should have by now, minus the phase it has.
      const t = f === 0 ? 0 : was + turn[k] + ((expected + off) * hop) / step - now;
      turns[n] = t - TAU * Math.round(t / TAU);
    }
    // Each peak rules up to the quietest bin between it and the next one.
    let k = 0;
    for (let n = 0; n < count; n++) {
      let edge = half;
      if (n + 1 < count) {
        edge = peaks[n] + 1;
        for (let j = edge; j < peaks[n + 1]; j++) if (loud[j] < loud[edge]) edge = j;
      }
      for (; k <= edge; k++) turn[k] = turns[n];
    }
    if (count === 0) turn.fill(0);

    lastRe.set(re);
    lastIm.set(im);
    for (let n = 0, j = 1; j < half; n++) {
      // Bins of one peak share their factor.
      const t = turn[j];
      const c = Math.cos(t);
      const s = Math.sin(t);
      for (; j < half && turn[j] === t; j++) {
        const m = size - j;
        const a = re[j];
        const b = im[j];
        re[j] = a * c - b * s;
        im[j] = a * s + b * c;
        const d = re[m];
        const e = im[m];
        re[m] = d * c + e * s;
        im[m] = e * c - d * s;
      }
    }
    re[0] = im[0] = re[half] = im[half] = 0;
    fft.run(im, re);
    for (let j = Math.max(0, -to); j < size && to + j < outLength; j++) {
      out[0][to + j] += re[j] * window[j] * gain;
      out[1][to + j] += im[j] * window[j] * gain;
    }
    if ((f & 255) === 0) report(f / frames);
  }
}

/** No two hits are closer than this, ms. */
const HIT_APART = 30;

/** Starts of the hits, in samples. */
function findHits(input: Stereo, sampleRate: number): number[] {
  const block = Math.round(sampleRate / 1000);
  const count = Math.floor(input[0].length / block);
  const energy = new Float64Array(count);
  for (let b = 0; b < count; b++) {
    let sum = 0;
    for (let i = b * block; i < (b + 1) * block; i++) sum += input[0][i] ** 2 + input[1][i] ** 2;
    energy[b] = sum;
  }
  // How much louder the next 4 ms are than the last 12, where that is a lot.
  const rise = new Float64Array(count);
  let around = 0;
  for (let b = 0; b < count; b++) {
    let past = 0;
    for (let i = Math.max(0, b - 12); i < b; i++) past += energy[i] / 12;
    let next = 0;
    for (let i = b; i < Math.min(count, b + 4); i++) next += energy[i] / 4;
    around += (energy[b] - around) * 0.001;
    if (next > 6 * past && next > 1.5 * around && next > 1e-7 * block) rise[b] = next - past;
  }
  const hits: number[] = [];
  for (let b = 0; b < count; b++) {
    if (!rise[b]) continue;
    // Only the steepest of its surroundings: taking a sound apart smears it a little to the front.
    let best = true;
    for (let i = Math.max(0, b - HIT_APART); best && i < Math.min(count, b + HIT_APART); i++) best = rise[i] < rise[b] || i === b;
    if (!best) continue;
    // Four milliseconds that start just before the hit are as loud as four that start with it.
    let at = b;
    while (at < b + 3 && energy[at] * 12 < energy[at + 1] + energy[at + 2] + energy[at + 3]) at++;
    hits.push(at * block);
  }
  return hits;
}

/** What is copied as it is around a hit, ms. */
const HIT_BEFORE = 4;
const HIT_AFTER = 22;

/** Short overlapping pieces, each as it was. Around a hit they move in step, so the hit happens once. */
function stretchHits(input: Stereo, out: Stereo, rate: number, size: number, sampleRate: number): void {
  const hop = size / 2;
  const window = hann(size);
  const hits = findHits(input, sampleRate);
  const length = input[0].length;
  const outLength = out[0].length;
  const pre = (HIT_BEFORE * sampleRate) / 1000;
  const post = (HIT_AFTER * sampleRate) / 1000;
  // Points between which the place in the recording moves evenly: [out, in, out, in, ...].
  const map: number[] = [-pre, -pre * rate];
  const add = (o: number, i: number): void => {
    if (o > map[map.length - 2] && i > map[map.length - 1]) map.push(o, i);
  };
  for (let n = 0; n < hits.length; n++) {
    const at = hits[n];
    const center = at / rate;
    const room = n + 1 < hits.length ? Math.min(hits[n + 1] - at, hits[n + 1] / rate - center) : Infinity;
    const after = Math.min(post, room * 0.6);
    // Close to the hit before, less is left whole in front.
    const space = n > 0 ? Math.min(at - hits[n - 1], center - hits[n - 1] / rate) * 0.3 : Infinity;
    const lead = Math.min(pre, space);
    add(center - lead, at - lead);
    add(center + after, at + after);
  }
  const lastOut = map[map.length - 2];
  const lastIn = map[map.length - 1];
  map.push(Math.max(lastOut + 1, outLength + size), lastIn + (Math.max(lastOut + 1, outLength + size) - lastOut) * rate);

  let m = 0;
  for (let to = -hop; to < outLength; to += hop) {
    const middle = to + hop;
    while (m + 4 < map.length && map[m + 2] <= middle) m += 2;
    const share = (middle - map[m]) / (map[m + 2] - map[m]);
    const from = Math.round(map[m + 1] + share * (map[m + 3] - map[m + 1])) - hop;
    for (let k = Math.max(0, -to, -from); k < size && to + k < outLength && from + k < length; k++) {
      out[0][to + k] += input[0][from + k] * window[k];
      out[1][to + k] += input[1][from + k] * window[k];
    }
  }
}

/** The two halves can add up to more than they did before. Peaks are rounded off instead of cut. */
function soften(x: Float32Array): void {
  for (let i = 0; i < x.length; i++) {
    const v = Math.abs(x[i]);
    if (v > KNEE) x[i] = Math.sign(x[i]) * (KNEE + (1 - KNEE) * Math.tanh((v - KNEE) / (1 - KNEE)));
  }
}
const KNEE = 0.86;

/**
 * `rate` is the speed: 0.5 makes the sound twice as long. Sample `i` of the result is what was heard at
 * sample `i * rate`. One or two channels.
 */
export function stretch(
  channels: readonly Float32Array[], sampleRate: number, rate: number, report: (done: number) => void = () => {},
): Float32Array<ArrayBuffer>[] {
  const input: Stereo = [Float32Array.from(channels[0]), Float32Array.from(channels[channels.length - 1])];
  const outLength = Math.max(1, Math.round(input[0].length / rate));
  const out: Stereo = [new Float32Array(outLength), new Float32Array(outLength)];
  // Sizes in time, not in samples.
  const unit = 2 ** Math.round(Math.log2(sampleRate / 44100));
  const tones = ringing(input, 2048 * unit, (d) => report(d * 0.45));
  for (let c = 0; c < 2; c++) for (let i = 0; i < input[c].length; i++) input[c][i] -= tones[c][i];
  stretchRinging(tones, out, rate, 4096 * unit, (d) => report(0.45 + d * 0.5));
  stretchHits(input, out, rate, 512 * unit, sampleRate);
  for (const x of out) soften(x);
  report(1);
  return channels.length > 1 ? out : [out[0]];
}
