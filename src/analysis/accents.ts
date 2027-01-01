import type { DifficultyId } from '../types.ts';
import { SLOTS, type Candidate, type Measure } from './grid.ts';
import type { Phrase } from './structure.ts';

interface Accents {
  /** Extra notes per row on the downbeat, the other beats, eighths and everything finer, as counted in ranked charts. */
  extra: readonly [number, number, number, number];
  most: 1 | 2 | 3;
  /** Least distance between chords, in beats. */
  room: number;
  /** How much stronger a hit must be for a third note than for a second one. */
  third: number;
}

export const ACCENTS: Record<DifficultyId, Accents> = {
  easy: { extra: [0.24, 0.12, 0, 0], most: 2, room: 0.9, third: 0 },
  normal: { extra: [0.48, 0.42, 0.08, 0], most: 2, room: 0.7, third: 0 },
  hard: { extra: [0.88, 0.7, 0.25, 0.08], most: 3, room: 0.4, third: 0.66 },
  expert: { extra: [1.25, 1.12, 0.42, 0.16], most: 3, room: 0.3, third: 0.5 },
};

export const rank = (slot: number) => (slot === 0 ? 0 : slot % SLOTS === 0 ? 1 : slot % 6 === 0 ? 2 : 3);

/**
 * Notes per row. Ranked charts say how many chords a phrase of this rhythm carries; the drums say where they go.
 * The same position of the bar gets the same answer throughout a phrase, unless one hit stands out.
 */
export function chordSizes(measures: Measure[], phrases: Phrase[], pool: Candidate[][], difficulty: DifficultyId): (1 | 2 | 3)[] {
  const tune = ACCENTS[difficulty];
  const flat = pool.flat();
  const sizes: (1 | 2 | 3)[] = flat.map(() => 1);
  const base = new Int32Array(pool.length + 1);
  pool.forEach((rows, m) => { base[m + 1] = base[m] + rows.length; });

  for (const phrase of phrases) {
    const from = base[phrase.from], to = base[phrase.to];
    const columns = new Map<number, { sum: number; count: number }>();
    let budget = 0;
    for (let i = from; i < to; i++) {
      const c = flat[i];
      budget += tune.extra[rank(c.slot)];
      const col = columns.get(c.slot) ?? { sum: 0, count: 0 };
      col.sum += weightOfHit(c);
      col.count++;
      columns.set(c.slot, col);
    }
    budget *= 0.45 + 0.75 * phrase.energy;

    const wishes: { i: number; size: 2 | 3; v: number }[] = [];
    for (let i = from; i < to; i++) {
      const c = flat[i];
      const col = columns.get(c.slot)!;
      const v = (0.4 * weightOfHit(c) + (0.6 * col.sum) / col.count) * POSITION[rank(c.slot)];
      if (tune.extra[rank(c.slot)] === 0) continue;
      wishes.push({ i, size: 2, v });
      if (tune.most === 3) wishes.push({ i, size: 3, v: v - tune.third });
    }
    wishes.sort((a, b) => b.v - a.v || a.i - b.i);
    for (const w of wishes) {
      if (budget < 0.5 || w.v < LEAST) break;
      if (w.size === 3 && sizes[w.i] !== 2) continue;
      const c = flat[w.i];
      const room = (measures[c.measure].length / 4) * tune.room;
      const near = (j: number) => j >= 0 && j < flat.length && sizes[j] > 1 && Math.abs(flat[j].t - c.t) < room;
      if (w.size === 2 && (near(w.i - 1) || near(w.i + 1))) continue;
      sizes[w.i] = w.size;
      budget--;
    }
  }
  return sizes;
}

const POSITION = [0.98, 1, 0.8, 0.52];
const LEAST = 0.3;

/** Drums weigh more than notes: a hit that is both deep and bright (kick with cymbal, snare) the most. */
function weightOfHit(c: Candidate): number {
  const low = Math.min(1, c.low), mid = Math.min(1, c.mid), high = Math.min(1, c.high);
  const drum = 0.5 * Math.max(low, 0.8 * mid) + 0.35 * Math.min(Math.max(low, mid), high) + 0.15 * low;
  return Math.min(1.3, c.strength) * (0.45 + 0.55 * drum) + 0.25 * drum;
}

