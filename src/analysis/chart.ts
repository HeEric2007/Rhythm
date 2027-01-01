import { DIFFICULTIES, type Chart, type DifficultyId, type Note } from '../types.ts';
import { chordSizes } from './accents.ts';
import { snapToGrid, type Candidate, type Measure } from './grid.ts';
import { holdLengths } from './holds.ts';
import { assignLanes, type Row } from './lanes.ts';
import type { Features, Onset } from './onsets.ts';
import { AS_MADE, selectRows, type Style } from './rhythm.ts';
import { starRating } from './stars.ts';
import { findPhrases, findRepeats, rateEnergy, type Phrase } from './structure.ts';
import type { BeatGrid } from './tempo.ts';
import { createRng } from './util.ts';

/** Works the way a mapper does: song structure, then rhythm, then accents and holds, then hands. */
export function buildCharts(
  f: Features, onsets: Onset[], grid: BeatGrid, duration: number, seed: number, style: Style = AS_MADE,
): Record<DifficultyId, Chart> {
  const measures = snapToGrid(onsets, grid, duration);
  rateEnergy(measures, f);
  const phrases = findPhrases(measures, findRepeats(measures, f));

  const out = {} as Record<DifficultyId, Chart>;
  let pool = measures.map((m) => m.items);
  // From hard to easy, so that every easier rhythm is a subset of the one above.
  for (const difficulty of [...DIFFICULTIES].reverse()) {
    pool = selectRows(measures, phrases, pool, difficulty, style);
    out[difficulty] = compose(measures, phrases, pool, grid, difficulty, seed, style.held);
  }
  let floor = 0;
  for (const d of DIFFICULTIES) {
    // Sparse songs can give two difficulties the same notes; keep the order meaningful.
    out[d].stars = Math.max(round2(out[d].stars), round2(floor + 0.1));
    floor = out[d].stars;
  }
  return out;
}

export const round2 = (x: number) => Math.round(x * 100) / 100;

function compose(
  measures: Measure[], phrases: Phrase[], pool: Candidate[][], grid: BeatGrid, difficulty: DifficultyId, seed: number, held: number,
): Chart {
  const items = pool.flat();
  const sizes = chordSizes(measures, phrases, pool, difficulty);
  const holds = holdLengths(items, sizes, grid, difficulty, held);
  const rows: Row[] = items.map((c, i) => ({
    t: c.t * 1000,
    beats: i === 0 ? 4 : ((c.t - items[i - 1].t) * 4) / measures[c.measure].length,
    size: sizes[i], hold: holds[i], pitch: c.pitch, tonal: c.tonal,
  }));
  const placed = assignLanes(rows, difficulty, createRng(seed ^ (DIFFICULTIES.indexOf(difficulty) * 0x9e3779b9)));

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
