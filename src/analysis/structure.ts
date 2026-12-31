import { PER_MEASURE, type Measure } from './grid.ts';
import { BANDS, frameAt, type Features } from './onsets.ts';
import { clamp, percentile } from './util.ts';

/** Earlier measure that sounds like measure i, or -1. */
export type References = Int32Array;

export function rateEnergy(measures: Measure[], f: Features): void {
  const loud = measures.map((m) => {
    const a = Math.floor(clamp(frameAt(m.start), 0, f.frames - 1));
    const b = Math.ceil(clamp(frameAt(m.start + m.length), a + 1, f.frames));
    let sum = 0;
    for (let i = a; i < b; i++) sum += 10 ** (f.loudness[i] / 10);
    return 10 * Math.log10(sum / (b - a) + 1e-9);
  });
  const busy = measures.map((m) => m.items.reduce((s, c) => s + Math.min(1, c.strength), 0) / m.length);
  const scale = (values: number[], least: number) => {
    const hi = percentile(values, 0.9), lo = Math.min(hi - least, percentile(values, 0.1));
    return values.map((v) => clamp((v - lo) / (hi - lo + 1e-9), 0, 1.05));
  };
  // The least range keeps small level changes in an even master from looking like verse and chorus.
  const l = scale(loud, 9), b = scale(busy, 3);
  const raw = measures.map((_, i) => 0.55 * l[i] + 0.45 * b[i]);
  measures.forEach((m, i) => {
    const before = raw[Math.max(0, i - 1)], after = raw[Math.min(raw.length - 1, i + 1)];
    m.energy = clamp(0.6 * raw[i] + 0.2 * before + 0.2 * after, 0, 1);
  });
}

/** For every measure, the earlier one it most resembles in rhythm, contour and timbre. */
export function findRepeats(measures: Measure[], f: Features): References {
  const n = measures.length;
  const refs = new Int32Array(n).fill(-1);
  const rhythm = new Float32Array(n * PER_MEASURE);
  const pitch = new Float32Array(n * PER_MEASURE);
  const timbre = new Float32Array(n * BANDS);
  for (let m = 0; m < n; m++) {
    let sum = 0;
    for (const c of measures[m].items) {
      const v = Math.min(1, c.strength);
      rhythm[m * PER_MEASURE + c.slot] = v;
      pitch[m * PER_MEASURE + c.slot] = c.tonal > 0.3 ? c.pitch : 0;
      sum += v * v;
    }
    sum = Math.sqrt(sum) || 1;
    for (let s = 0; s < PER_MEASURE; s++) rhythm[m * PER_MEASURE + s] /= sum;

    const a = Math.floor(clamp(frameAt(measures[m].start), 0, f.frames - 1));
    const b = Math.ceil(clamp(frameAt(measures[m].start + measures[m].length), a + 1, f.frames));
    let norm = 0, mean = 0;
    for (let q = 0; q < BANDS; q++) {
      let v = 0;
      for (let i = a; i < b; i += 3) v += f.mel[i * BANDS + q];
      timbre[m * BANDS + q] = v;
      mean += v / BANDS;
    }
    for (let q = 0; q < BANDS; q++) {
      timbre[m * BANDS + q] -= mean;
      norm += timbre[m * BANDS + q] ** 2;
    }
    norm = Math.sqrt(norm) || 1;
    for (let q = 0; q < BANDS; q++) timbre[m * BANDS + q] /= norm;
  }

  const uses = new Int32Array(n);
  const root = Int32Array.from({ length: n }, (_, i) => i);
  for (let m = 1; m < n; m++) {
    if (measures[m].items.length < 3) continue;
    let best = 0;
    for (let p = Math.max(0, m - 96); p < m; p++) {
      const lag = m - p;
      let r = 0, t = 0, same = 0, both = 0;
      for (let s = 0; s < PER_MEASURE; s++) {
        const a = m * PER_MEASURE + s, b = p * PER_MEASURE + s;
        r += rhythm[a] * rhythm[b];
        if (pitch[a] > 0 && pitch[b] > 0) {
          both++;
          if (Math.abs(pitch[a] - pitch[b]) < 0.8) same++;
        }
      }
      if (r < 0.8) continue;
      for (let q = 0; q < BANDS; q++) t += timbre[m * BANDS + q] * timbre[p * BANDS + q];
      // Two- and four-bar phrases come back as a whole; a bar right after itself is less useful.
      const bonus = lag % 8 === 0 ? 0.06 : lag % 4 === 0 ? 0.05 : lag % 2 === 0 ? 0.01 : -0.06;
      const tune = both >= 3 ? same / both : 0.7;
      const score = 0.55 * r + 0.2 * t + 0.25 * tune + bonus - 0.012 * uses[root[p]];
      if (score > best) { best = score; refs[m] = p; }
    }
    if (best < 0.84) { refs[m] = -1; continue; }
    root[m] = root[refs[m]];
    uses[root[m]]++;
  }
  return refs;
}

/** A stretch of measures, usually four, that is mapped as one idea. */
export interface Phrase {
  from: number;
  /** Exclusive. */
  to: number;
  energy: number;
  /** Earlier phrase with the same music, or -1. */
  like: number;
}

const PHRASE = 4;

/** Cuts the song where the music changes: every four measures, counted from where that fits best. */
export function findPhrases(measures: Measure[], refs: References): Phrase[] {
  const n = measures.length;
  const change = measures.map((m, i) => (i === 0 ? 0 : Math.abs(m.energy - measures[i - 1].energy)
    // Leaving a run of familiar measures, or entering one, is a border as well.
    + (refs[i] >= 0 && refs[i] === refs[i - 1] + 1 ? 0 : 0.12)));
  let shift = 0, best = -1;
  for (let s = 0; s < PHRASE; s++) {
    let sum = 0;
    for (let m = s; m < n; m += PHRASE) sum += change[m];
    if (sum > best + 1e-6) { best = sum; shift = s; }
  }
  const cuts = [0];
  for (let m = 1; m < n; m++) {
    if ((m - shift) % PHRASE === 0 || Math.abs(measures[m].energy - measures[m - 1].energy) > SECTION_JUMP) cuts.push(m);
  }
  cuts.push(n);

  const phraseOf = new Int32Array(n);
  const phrases: Phrase[] = [];
  for (let p = 0; p + 1 < cuts.length; p++) {
    const from = cuts[p], to = cuts[p + 1];
    const votes = new Map<number, number>();
    let energy = 0;
    for (let m = from; m < to; m++) {
      phraseOf[m] = p;
      energy += measures[m].energy / (to - from);
      const q = refs[m] >= 0 ? phraseOf[refs[m]] : p;
      if (q !== p) votes.set(q, (votes.get(q) ?? 0) + 1);
    }
    let like = -1, most = (to - from) / 2 - 0.01;
    for (const [q, count] of votes) if (count > most) { most = count; like = q; }
    phrases.push({ from, to, energy, like });
  }
  return phrases;
}

const SECTION_JUMP = 0.28;
