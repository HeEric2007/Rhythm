import { DIFFICULTIES, type Chart, type DifficultyId, type Note } from '../types.ts';
import { assignLanes, type References, type Row } from './lanes.ts';
import { BANDS, frameAt, type Features, type Onset } from './onsets.ts';
import { starRating } from './stars.ts';
import type { BeatGrid } from './tempo.ts';
import { clamp, createRng, percentile } from './util.ts';

/** Slots per beat: divisible by 4 (sixteenths) and 3 (triplets). */
const SLOTS = 12;
const PER_MEASURE = SLOTS * 4;

interface Tuning {
  /** Notes per second in an energetic passage. */
  nps: number;
  /** Least time between rows, ms. */
  minGap: number;
  /** Onsets weaker than this are left out. */
  floor: number;
  /** Metrical weight of downbeat, beat, eighth, sixteenth, triplet. */
  weight: [number, number, number, number, number];
  /** Share of rows that may be chords, and the room a chord needs on both sides (ms). */
  chords: number;
  chordGap: number;
  /** Share of notes that may be holds, and how many other rows may fall inside one. */
  holds: number;
  inside: number;
}

const TUNING: Record<DifficultyId, Tuning> = {
  easy: { nps: 2.05, minGap: 330, floor: 0.34, weight: [1.25, 1, 0.42, 0.04, 0.3], chords: 0, chordGap: 0, holds: 0.14, inside: 1 },
  normal: { nps: 3.6, minGap: 190, floor: 0.28, weight: [1.15, 1, 0.8, 0.3, 0.6], chords: 0.08, chordGap: 270, holds: 0.13, inside: 2 },
  hard: { nps: 6, minGap: 112, floor: 0.2, weight: [1.1, 1, 0.9, 0.62, 0.8], chords: 0.17, chordGap: 180, holds: 0.11, inside: 3 },
  expert: { nps: 9.6, minGap: 78, floor: 0.16, weight: [1.05, 1, 0.95, 0.85, 0.9], chords: 0.27, chordGap: 95, holds: 0.09, inside: 4 },
};

interface Candidate {
  /** Seconds. */
  t: number;
  measure: number;
  slot: number;
  strength: number;
  low: number;
  mid: number;
  high: number;
  pitch: number;
  tonal: number;
  sustain: number;
}

interface Measure {
  start: number;
  length: number;
  items: Candidate[];
  /** 0 (quiet) to 1 (chorus). */
  energy: number;
}

export function buildCharts(
  f: Features, onsets: Onset[], grid: BeatGrid, duration: number, seed: number,
): Record<DifficultyId, Chart> {
  const measures = snapToGrid(onsets, grid, duration);
  rateEnergy(measures, f);
  const refs = findRepeats(measures, f);

  const out = {} as Record<DifficultyId, Chart>;
  let pool = measures.map((m) => m.items);
  // From hard to easy, so that every easier rhythm is a subset of the one above.
  for (const difficulty of [...DIFFICULTIES].reverse()) {
    pool = selectRows(measures, pool, refs, TUNING[difficulty]);
    out[difficulty] = compose(measures, pool, refs, grid, difficulty, seed);
  }
  let floor = 0;
  for (const d of DIFFICULTIES) {
    // Sparse songs can give two difficulties the same notes; keep the order meaningful.
    out[d].stars = Math.max(round2(out[d].stars), round2(floor + 0.1));
    floor = out[d].stars;
  }
  return out;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

function snapToGrid(onsets: Onset[], grid: BeatGrid, duration: number): Measure[] {
  const { beats, downbeat } = grid;
  const beatAt = (b: number) => {
    if (b < 0) return beats[0] + b * (beats[1] - beats[0]);
    const n = beats.length;
    return b < n ? beats[b] : beats[n - 1] + (b - n + 1) * (beats[n - 1] - beats[n - 2]);
  };
  // Measure 0 holds the pick-up before the first downbeat (it may start before the audio does).
  const origin = downbeat - 4;
  const count = Math.max(1, Math.ceil((beats.length - origin) / 4));
  const measures: Measure[] = [];
  for (let m = 0; m < count; m++) {
    const start = beatAt(origin + 4 * m);
    measures.push({ start, length: beatAt(origin + 4 * m + 4) - start, items: [], energy: 0 });
  }

  const placed: { o: Onset; beat: number; u: number; gap: number; m: number }[] = [];
  let b = -1;
  for (const o of onsets) {
    while (b + 1 < beats.length && beats[b + 1] <= o.time) b++;
    const start = beatAt(b), gap = beatAt(b + 1) - start;
    placed.push({ o, beat: b, u: (o.time - start) / gap, gap, m: Math.floor((b - origin) / 4) });
  }

  // Off-beat sixteenths sit late in swung music; follow the played timing instead of dropping them.
  const swing = findSwing(placed);
  const straight = (tick: number) => (tick % 2 === 0 ? tick / 4 : (tick - 1 + 2 * swing) / 4);
  const nearest = (u: number, div: 3 | 4) => {
    if (div === 3) return Math.round(u * 3);
    let best = 0;
    for (let k = 1; k <= 4; k++) if (Math.abs(u - straight(k)) < Math.abs(u - straight(best))) best = k;
    return best;
  };

  // Votes for triplets against sixteenths, off the beat only, pooled over neighbouring measures.
  const three = new Float64Array(count + 2), four = new Float64Array(count + 2);
  for (const p of placed) {
    const e3 = Math.abs(p.u * 3 - Math.round(p.u * 3)) / 3 * p.gap;
    const e4 = Math.abs(p.u - straight(nearest(p.u, 4))) * p.gap;
    const c3 = Math.exp(-((e3 / 0.013) ** 2)), c4 = Math.exp(-((e4 / 0.013) ** 2));
    if (Math.min(p.u, 1 - p.u) * p.gap < 0.03) continue;
    three[p.m + 1] += c3 * p.o.strength;
    four[p.m + 1] += c4 * p.o.strength;
  }
  const ternary = measures.map((_, m) => {
    const s3 = three[m] + 2 * three[m + 1] + three[m + 2];
    const s4 = four[m] + 2 * four[m + 1] + four[m + 2];
    return s3 > 5 && s3 > 1.7 * s4;
  });

  const byKey = new Map<number, Candidate>();
  for (const p of placed) {
    const div = ternary[p.m] ? 3 : 4;
    const tick = nearest(p.u, div);
    const at = beatAt(p.beat) + (div === 3 ? tick / 3 : straight(tick)) * p.gap;
    if (Math.abs(p.o.time - at) > Math.min(grid.steady ? 0.036 : 0.045, (0.42 * p.gap) / div)) continue;
    if (at < 0 || at > duration) continue;
    const key = (p.beat - origin) * SLOTS + (tick * SLOTS) / div;
    const old = byKey.get(key);
    const c: Candidate = {
      t: at, measure: Math.floor(key / PER_MEASURE), slot: key % PER_MEASURE,
      strength: p.o.strength, low: p.o.low, mid: p.o.mid, high: p.o.high,
      pitch: p.o.pitch, tonal: p.o.tonal, sustain: p.o.sustain,
    };
    if (old) {
      const top = old.strength >= c.strength ? old : c;
      byKey.set(key, {
        ...top, low: Math.max(old.low, c.low), mid: Math.max(old.mid, c.mid), high: Math.max(old.high, c.high),
        sustain: Math.max(old.sustain, c.sustain),
      });
    } else byKey.set(key, c);
  }
  for (const [, c] of [...byKey].sort((a, z) => a[0] - z[0])) measures[c.measure]?.items.push(c);
  return measures;
}

/** Position of the off-beat sixteenth inside its eighth: 0.5 is straight, about 0.67 a full shuffle. */
function findSwing(placed: { o: Onset; u: number; gap: number }[]): number {
  const mass = (r: number) => {
    let sum = 0;
    for (const p of placed) {
      const v = p.u * 2 - Math.floor(p.u * 2);
      const e = ((v - r) * p.gap) / 2 / 0.011;
      if (Math.abs(e) < 3) sum += p.o.strength * Math.exp(-e * e);
    }
    return sum;
  };
  const total = placed.reduce((sum, p) => sum + p.o.strength, 0);
  const gap = percentile(placed.map((p) => p.gap), 0.5);
  let best = 0.5, bestMass = 0;
  for (let r = 0.5; r <= 0.72; r += 0.01) {
    const v = mass(r);
    if (v > bestMass) { bestMass = v; best = r; }
  }
  // Eighth triplets fill the mirrored position as well, a shuffle does not.
  const clear = bestMass > 1.4 * mass(0.5) && bestMass > 0.07 * total && mass(1 - best) < 0.5 * bestMass;
  return clear && ((best - 0.5) * gap) / 2 > 0.01 ? best : 0.5;
}

function rateEnergy(measures: Measure[], f: Features): void {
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
function findRepeats(measures: Measure[], f: Features): References {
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

function weightOf(slot: number, w: Tuning['weight']): number {
  if (slot === 0) return w[0];
  const s = slot % SLOTS;
  if (s === 0) return slot === 24 ? (w[0] + w[1]) / 2 : w[1];
  if (s === 6) return w[2];
  return s % 3 === 0 ? w[3] : w[4];
}

function selectRows(measures: Measure[], pool: Candidate[][], refs: References, tune: Tuning): Candidate[][] {
  const gap = tune.minGap / 1000 - 0.0005;
  const picked: Candidate[][] = [];
  let carry = 0;
  for (let m = 0; m < measures.length; m++) {
    const { length, energy } = measures[m];
    const target = tune.nps * length * (0.42 + 0.63 * energy);
    const quota = target / (1 + tune.chords) + carry;
    const before = refs[m] >= 0 ? new Set(picked[refs[m]].map((c) => c.slot)) : null;
    const options = pool[m]
      .filter((c) => c.strength >= tune.floor)
      .map((c) => ({ c, score: Math.min(1.2, c.strength) ** 0.7 * weightOf(c.slot, tune.weight) * (before ? (before.has(c.slot) ? 1.3 : 0.8) : 1) }));
    const chosen: Candidate[] = [];
    const taken = new Set<number>();
    const previous = picked[m - 1];

    while (chosen.length + 0.5 < quota) {
      let best: { c: Candidate; score: number } | null = null, bestScore = 0;
      for (const o of options) {
        if (taken.has(o.c.slot)) continue;
        let v = o.score;
        const s = o.c.slot % SLOTS;
        // A lone sixteenth sounds like a mistake; next to an eighth or a beat it reads as a run.
        if (s % 6 !== 0) {
          const step = s % 3 === 0 ? 3 : 4;
          if (!taken.has(o.c.slot - step) && !taken.has(o.c.slot + step)) v *= 0.7;
        }
        if (v > bestScore) { bestScore = v; best = o; }
      }
      if (!best || bestScore < 0.09) break;
      const { c } = best;
      taken.add(c.slot);
      if (chosen.some((q) => Math.abs(q.t - c.t) < gap)) { options.splice(options.indexOf(best), 1); continue; }
      const tail = previous?.[previous.length - 1];
      if (tail && c.t - tail.t < gap) {
        // A strong downbeat wins against the pick-up note that crowds it.
        const old = tail.strength ** 0.7 * weightOf(tail.slot, tune.weight);
        if (bestScore < old * 1.1) { options.splice(options.indexOf(best), 1); continue; }
        previous.pop();
      }
      chosen.push(c);
    }
    carry = clamp(quota - chosen.length, -0.5, 0.5);
    chosen.sort((a, b) => a.t - b.t);
    picked.push(chosen);
  }
  return picked;
}

/**
 * Averages a per-row score over all rows at the same place of similar measures, so that a
 * returning riff gets the same chords and holds every time.
 */
function shareAmongRepeats(items: Candidate[], refs: References, scores: Float64Array): Float64Array {
  const groups = new Map<number, { sum: number; count: number }>();
  const keys = items.map((c) => {
    let root = c.measure;
    while (refs[root] >= 0) root = refs[root];
    return root * PER_MEASURE + c.slot;
  });
  keys.forEach((key, i) => {
    const g = groups.get(key) ?? { sum: 0, count: 0 };
    g.sum += scores[i];
    g.count++;
    groups.set(key, g);
  });
  return scores.map((v, i) => {
    const g = groups.get(keys[i])!;
    return 0.15 * v + (0.85 * g.sum) / g.count;
  });
}

function compose(
  measures: Measure[], pool: Candidate[][], refs: References, grid: BeatGrid, difficulty: DifficultyId, seed: number,
): Chart {
  const tune = TUNING[difficulty];
  const items = pool.flat();
  const sizes = chordSizes(measures, pool, refs, tune, difficulty);
  const holds = holdLengths(items, refs, sizes, grid, difficulty);
  const rows: Row[] = items.map((c, i) => ({
    t: c.t * 1000, measure: c.measure, slot: c.slot, size: sizes[i], hold: holds[i], pitch: c.pitch, tonal: c.tonal,
  }));
  const placed = assignLanes(rows, refs, difficulty, createRng(seed ^ (DIFFICULTIES.indexOf(difficulty) * 0x9e3779b9)));

  const notes: Note[] = [];
  rows.forEach((row, i) => {
    for (const p of placed[i]) notes.push({ t: round2(row.t), lane: p.lane, d: round2(p.hold) });
  });
  const span = notes.length > 1 ? (notes[notes.length - 1].t - notes[0].t) / 1000 : 0;
  return {
    difficulty,
    notes,
    stars: starRating(notes),
    nps: round2(span > 0 ? notes.length / Math.max(1, span) : notes.length),
  };
}

function chordSizes(
  measures: Measure[], pool: Candidate[][], refs: References, tune: Tuning, difficulty: DifficultyId,
): (1 | 2 | 3)[] {
  const flat = pool.flat();
  const sizes: (1 | 2 | 3)[] = flat.map(() => 1);
  if (tune.chords === 0) return sizes;
  const room = tune.chordGap / 1000 - 0.0005;
  const accents = shareAmongRepeats(flat, refs, Float64Array.from(flat, (c) => {
    const full = Math.min(1, c.low) * Math.min(1, Math.max(c.mid, c.high));
    return c.strength * (0.7 + 0.3 * weightOf(c.slot, tune.weight)) + 0.4 * full;
  }));
  let owed = 0, base = 0, rowsSinceTriple = 99;
  for (let m = 0; m < pool.length; m++) {
    const rows = pool[m];
    owed = Math.min(owed + rows.length * tune.chords * (0.45 + 0.75 * measures[m].energy), 5);
    const ranked: { i: number; accent: number }[] = [];
    rows.forEach((c, k) => {
      const i = base + k;
      const before = i > 0 ? c.t - flat[i - 1].t : 9, after = i + 1 < flat.length ? flat[i + 1].t - c.t : 9;
      if (Math.min(before, after) < room) return;
      if (c.strength > 0.5 && accents[i] > 0.85) ranked.push({ i, accent: accents[i] });
    });
    ranked.sort((a, b) => b.accent - a.accent || a.i - b.i);
    for (const r of ranked) {
      if (owed < 0.75) break;
      sizes[r.i] = 2;
      owed -= 1;
    }
    rowsSinceTriple += rows.length;
    const top = ranked[0];
    if (difficulty === 'expert' && top && top.accent > 1.25 && flat[top.i].slot % 24 === 0 && rowsSinceTriple > 40) {
      sizes[top.i] = 3;
      rowsSinceTriple = 0;
    }
    base += rows.length;
  }
  return sizes;
}

/** Hold length per row in ms, 0 for taps. */
function holdLengths(
  items: Candidate[], refs: References, sizes: number[], grid: BeatGrid, difficulty: DifficultyId,
): Float64Array {
  const tune = TUNING[difficulty];
  const out = new Float64Array(items.length);
  const notes = sizes.reduce((a, b) => a + b, 0);
  const budget = Math.floor(notes * tune.holds);
  const parallel = difficulty === 'expert' ? 2 : 1;
  const fine = difficulty === 'easy' || difficulty === 'normal' ? 2 : 4;
  const { beats } = grid;

  const ends = new Float64Array(items.length), scores = new Float64Array(items.length);
  let b = 0;
  items.forEach((c, i) => {
    while (b + 2 < beats.length && beats[b + 1] <= c.t + 1e-6) b++;
    const beat = beats[b + 1] - beats[b];
    const least = Math.max(0.5 * beat, 0.24);
    if (c.sustain < least * 1.05) return;
    let limit = c.t + Math.min(c.sustain, 4 * beat);
    // Leave no more rows inside than the player can handle with the remaining fingers.
    const over = items[i + tune.inside + 1];
    if (over) limit = Math.min(limit, over.t);
    let k = b;
    while (k + 2 < beats.length && beats[k + 1] <= limit) k++;
    const step = (beats[k + 1] - beats[k]) / fine;
    const end = beats[k] + Math.floor((limit - beats[k]) / step + 0.12) * step;
    if (end - c.t < least - 1e-3) return;
    ends[i] = end;
    scores[i] = Math.min(4, (end - c.t) / beat) * (0.5 + 0.5 * c.tonal) * (0.4 + 0.6 * Math.min(1, c.strength));
  });

  const shared = shareAmongRepeats(items, refs, scores);
  const wanted: { i: number; end: number; score: number }[] = [];
  for (let i = 0; i < items.length; i++) if (ends[i] > 0) wanted.push({ i, end: ends[i], score: shared[i] });
  wanted.sort((a, z) => z.score - a.score || a.i - z.i);
  let used = 0;
  const spans: [number, number][] = [];
  for (const w of wanted) {
    if (used >= budget) break;
    const start = items[w.i].t;
    let busy = 0;
    for (const [s, e] of spans) if (s < w.end + 0.05 && e > start - 0.05) busy++;
    if (busy >= parallel) continue;
    spans.push([start, w.end]);
    out[w.i] = (w.end - start) * 1000;
    used++;
  }
  return out;
}
