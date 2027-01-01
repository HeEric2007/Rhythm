import type { DifficultyId } from '../types.ts';
import { PER_MEASURE, SLOTS, type Candidate, type Measure } from './grid.ts';
import type { Phrase } from './structure.ts';

interface Rhythm {
  /** Rows per second in the busiest passages. */
  rate: number;
  /** Least time between rows, ms. */
  minGap: number;
  /** Sounds weaker than this are left out; those on the beat may be weaker by half. */
  floor: number;
  /** How readily a downbeat, beat, eighth, sixteenth and triplet is used. */
  weight: readonly [number, number, number, number, number];
  /** Longest run of the difficulty's fastest rhythm, in rows, and the gap (in beats) it counts at. */
  run: number;
  runGap: number;
}

export const RHYTHM: Record<DifficultyId, Rhythm> = {
  easy: { rate: 2.6, minGap: 300, floor: 0.3, weight: [1.5, 1.25, 0.5, 0, 0.18], run: 5, runGap: 0.55 },
  normal: { rate: 4.4, minGap: 165, floor: 0.25, weight: [1.5, 1.35, 0.85, 0.36, 0.5], run: 5, runGap: 0.3 },
  hard: { rate: 6.9, minGap: 88, floor: 0.24, weight: [1.4, 1.3, 1.05, 0.62, 0.7], run: 17, runGap: 0.3 },
  expert: { rate: 10, minGap: 62, floor: 0.19, weight: [1.3, 1.2, 1.1, 0.8, 0.9], run: 33, runGap: 0.3 },
};

/** What is different when the notes follow one part of the music only. */
export interface Style {
  /** How many times more notes than usual may be held. */
  held: number;
  /** Least weight of a sound between two eighths. Zero leaves it to the difficulty. */
  between: number;
}

export const AS_MADE: Readonly<Style> = Object.freeze({ held: 1, between: 0 });

/** Share of the full density a calm passage gets; the best charts are about 1.6 times busier at their peak. */
const CALM = 0.42;

export function weightOf(slot: number, w: Rhythm['weight']): number {
  if (slot === 0) return w[0];
  const s = slot % SLOTS;
  if (s === 0) return slot === 24 ? (w[0] + w[1]) / 2 : w[1];
  if (s === 6) return w[2];
  return s % 3 === 0 ? w[3] : w[4];
}

/**
 * Picks the sounds one difficulty plays, phrase by phrase.
 *
 * A mapper settles on a rhythm for a phrase ("the kick and the hats, in eighths") and keeps to it, then adds the
 * fills. So whole columns are chosen first: a column is one position of the bar in all measures of the
 * phrase. Whatever density is left goes to single strong sounds outside of the pattern.
 */
export function selectRows(
  measures: Measure[], phrases: Phrase[], pool: Candidate[][], difficulty: DifficultyId, { between }: Style = AS_MADE,
): Candidate[][] {
  const made = RHYTHM[difficulty], { weight } = made;
  const tune: Rhythm = { ...made, weight: [weight[0], weight[1], Math.max(between, weight[2]), Math.max(between, weight[3]), Math.max(between, weight[4])] };
  const picked: Candidate[][] = measures.map(() => []);
  const patterns: Set<number>[] = [];

  for (const phrase of phrases) {
    const bars = phrase.to - phrase.from;
    const items = pool.slice(phrase.from, phrase.to).flat();
    const heard = new Map<number, number>();
    for (const c of items) heard.set(c.slot, (heard.get(c.slot) ?? 0) + Math.min(1, c.strength) / bars);
    // A faint sound counts where the same place in the other bars is clear, and hardly at all by itself.
    const usable = items.filter((c) => {
      const s = c.slot % SLOTS;
      const need = tune.floor * (s === 0 ? 0.6 : s % 6 === 0 ? 0.9 : s % 3 === 0 ? 1 : 1.6);
      return 0.45 * c.strength + 0.55 * heard.get(c.slot)! >= need;
    });
    let seconds = 0;
    for (let m = phrase.from; m < phrase.to; m++) seconds += measures[m].length;
    const target = tune.rate * (CALM + (1 - CALM) * phrase.energy) * seconds;

    const columns = new Map<number, { rows: Candidate[]; level: number }>();
    for (const c of usable) {
      const col = columns.get(c.slot) ?? { rows: [], level: 0 };
      col.rows.push(c);
      col.level += Math.min(1.2, c.strength) / bars;
      columns.set(c.slot, col);
    }
    const same = phrase.like >= 0 ? patterns[phrase.like] : undefined;
    const pattern = new Set<number>();
    const chosen = new Set<Candidate>();
    const fits = (slot: number) => {
      // Sixteenths and triplets lean on the eighths around them; alone they read as mistakes.
      const s = slot % SLOTS;
      if (s % 6 === 0) return 1;
      const step = s % 3 === 0 ? 3 : 4;
      const near = (q: number) => pattern.has((q + PER_MEASURE) % PER_MEASURE);
      return 0.45 + 0.3 * (near(slot - step) ? 1 : 0) + 0.25 * (near(slot + step) ? 1 : 0);
    };

    while (chosen.size < target) {
      let slot = -1, best = LEAST_COLUMN;
      for (const [s, col] of columns) {
        if (pattern.has(s)) continue;
        // The other half of the bar usually plays the same part.
        const twin = pattern.has((s + PER_MEASURE / 2) % PER_MEASURE) ? 1.15 : 1;
        const known = same ? (same.has(s) ? 1.35 : 0.85) : 1;
        const v = col.level ** 0.7 * weightOf(s, tune.weight) * fits(s) * twin * known;
        if (v > best) { best = v; slot = s; }
      }
      if (slot < 0) break;
      const { rows } = columns.get(slot)!;
      // Half a column would break the pattern; leave the rest to the accents instead.
      if (chosen.size + rows.length > target * 1.12 && pattern.size > 0) break;
      pattern.add(slot);
      for (const c of rows) chosen.add(c);
    }
    patterns.push(pattern);

    const extra = usable.filter((c) => !chosen.has(c)).map((c) => ({
      c, v: Math.min(1.4, c.strength) * weightOf(c.slot, tune.weight) * fits(c.slot),
    })).sort((a, b) => b.v - a.v || a.c.t - b.c.t);
    for (const { c, v } of extra) {
      if (chosen.size >= target * 1.05 || v < LEAST_ACCENT) break;
      chosen.add(c);
    }
    for (const c of items) if (chosen.has(c)) picked[c.measure].push(c);
  }
  return thin(picked, measures, tune);
}

const LEAST_COLUMN = 0.1;
/** Sounds outside of the pattern have to stand out; from a third of a strong hit on. */
const LEAST_ACCENT = 0.3;

/** Enforces the least gap and lets the hands breathe after a long run, always dropping the lesser sound. */
function thin(picked: Candidate[][], measures: Measure[], tune: Rhythm): Candidate[][] {
  const value = (c: Candidate) => Math.min(1.2, c.strength) ** 0.5 * weightOf(c.slot, tune.weight);
  const gap = tune.minGap / 1000 - 0.0005;
  let rows: Candidate[] = [];
  for (const c of picked.flat()) {
    let drop = false;
    while (rows.length > 0 && c.t - rows[rows.length - 1].t < gap) {
      if (value(rows[rows.length - 1]) >= value(c)) { drop = true; break; }
      rows.pop();
    }
    if (!drop) rows.push(c);
  }

  const fast = (a: Candidate, b: Candidate) => b.t - a.t < (measures[a.measure].length / 4) * tune.runGap;
  const out: Candidate[] = [];
  for (let from = 0; from < rows.length;) {
    let to = from + 1;
    while (to < rows.length && fast(rows[to - 1], rows[to])) to++;
    let run = rows.slice(from, to);
    while (run.length > tune.run) {
      // Pause right before a strong beat near the end of the allowed length: that is where a phrase ends.
      let cut = tune.run - 1, best = -1;
      for (let i = Math.max(2, tune.run - Math.ceil(tune.run / 3)); i < tune.run; i++) {
        const next = run[i + 1];
        const v = weightOf(run[i].slot, tune.weight) < weightOf(next.slot, tune.weight) ? value(next) - value(run[i]) : 0;
        if (v >= best) { best = v; cut = i; }
      }
      out.push(...run.slice(0, cut));
      run = run.slice(cut + 1);
    }
    out.push(...run);
    from = to;
  }
  rows = out;
  const result: Candidate[][] = measures.map(() => []);
  for (const c of rows) result[c.measure].push(c);
  return result;
}
