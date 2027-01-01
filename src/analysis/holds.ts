import type { DifficultyId } from '../types.ts';
import type { Candidate } from './grid.ts';
import type { BeatGrid } from './tempo.ts';

interface Holds {
  /** Largest share of notes that are held. */
  share: number;
  /** Shortest hold, and how many other rows may start during one. */
  least: number;
  inside: number;
}

export const HOLDS: Record<DifficultyId, Holds> = {
  easy: { share: 0.1, least: 1, inside: 0 },
  normal: { share: 0.11, least: 0.5, inside: 0 },
  hard: { share: 0.12, least: 0.5, inside: 1 },
  expert: { share: 0.13, least: 0.5, inside: 2 },
};

/** Hold length per row in ms, 0 for taps. Only sounds that keep ringing are held, for as long as they ring. */
export function holdLengths(items: Candidate[], sizes: number[], grid: BeatGrid, difficulty: DifficultyId, held = 1): Float64Array {
  const tune = HOLDS[difficulty];
  const out = new Float64Array(items.length);
  const budget = Math.floor(sizes.reduce((a, b) => a + b, 0) * tune.share * held);
  const fine = tune.least >= 1 ? 2 : 4;
  const { beats } = grid;

  const wanted: { i: number; end: number; score: number }[] = [];
  let b = 0;
  items.forEach((c, i) => {
    while (b + 2 < beats.length && beats[b + 1] <= c.t + 1e-6) b++;
    const beat = beats[b + 1] - beats[b];
    const least = Math.max(tune.least * beat, 0.24);
    if (c.sustain < least * 0.95 || c.tonal < 0.2) return;
    let limit = c.t + Math.min(c.sustain, 4 * beat);
    const over = items[i + tune.inside + 1];
    if (over) limit = Math.min(limit, over.t);
    let k = b;
    while (k + 2 < beats.length && beats[k + 1] <= limit) k++;
    const step = (beats[k + 1] - beats[k]) / fine;
    let end = beats[k] + Math.floor((limit - beats[k]) / step + 0.12) * step;
    // Let go together with a note, or clearly before it.
    if (over && Math.abs(over.t - end) < 0.02) end = over.t;
    if (end - c.t < least - 0.012) return;
    wanted.push({
      i, end, score: Math.min(4, (end - c.t) / beat) * (0.3 + 0.7 * c.tonal) * (0.4 + 0.6 * Math.min(1, c.strength)),
    });
  });

  wanted.sort((a, z) => z.score - a.score || a.i - z.i);
  let used = 0;
  const spans: [number, number][] = [];
  for (const w of wanted) {
    if (used >= budget) break;
    const start = items[w.i].t;
    if (spans.some(([s, e]) => s < w.end - 0.001 && e > start + 0.001)) continue;
    spans.push([start, w.end]);
    out[w.i] = (w.end - start) * 1000;
    used++;
  }
  return out;
}
