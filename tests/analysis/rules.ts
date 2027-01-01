import { expect } from 'vitest';
import { DIFFICULTIES, type Beatmap, type Note } from '../../src/types.ts';

const MIN_GAP = { easy: 300, normal: 165, hard: 88, expert: 62 };

export function rowsOf(notes: Note[]): Note[][] {
  const rows: Note[][] = [];
  for (const n of notes) {
    const last = rows[rows.length - 1];
    if (last && last[0].t === n.t) last.push(n);
    else rows.push([n]);
  }
  return rows;
}

/** What every set of charts keeps to. `held` is the largest share of long notes. */
export function checkCharts(map: Beatmap, held = 0.2): void {
  const count = DIFFICULTIES.map((d) => map.charts[d].notes.length);
  const stars = DIFFICULTIES.map((d) => map.charts[d].stars);
  for (let i = 1; i < 4; i++) {
    expect(count[i]).toBeGreaterThanOrEqual(count[i - 1]);
    expect(stars[i]).toBeGreaterThan(stars[i - 1]);
  }

  for (const d of DIFFICULTIES) {
    const { notes, difficulty } = map.charts[d];
    expect(difficulty).toBe(d);
    const free = [-1e9, -1e9, -1e9, -1e9];
    notes.forEach((n, i) => {
      expect(Number.isFinite(n.t) && Number.isFinite(n.d)).toBe(true);
      expect(n.t).toBeGreaterThanOrEqual(0);
      expect(n.t + n.d).toBeLessThanOrEqual(map.durationMs + 1);
      if (i > 0) expect(n.t > notes[i - 1].t || (n.t === notes[i - 1].t && n.lane > notes[i - 1].lane)).toBe(true);
      expect(n.t).toBeGreaterThanOrEqual(free[n.lane]);
      free[n.lane] = n.t + (n.d > 0 ? n.d + 79.9 : 1);
    });

    const rows = rowsOf(notes);
    for (let i = 1; i < rows.length; i++) expect(rows[i][0].t - rows[i - 1][0].t).toBeGreaterThanOrEqual(MIN_GAP[d] - 1);
    const most = Math.max(...rows.map((r) => r.length));
    expect(most).toBeLessThanOrEqual(d === 'easy' || d === 'normal' ? 2 : 3);

    const holds = notes.filter((n) => n.d > 0);
    expect(holds.length).toBeLessThanOrEqual(held * notes.length);
    for (const h of holds) expect(h.d).toBeGreaterThan(200);
    if (d === 'easy' || d === 'normal') {
      for (const h of holds) expect(notes.filter((n) => n.t > h.t + 1 && n.t < h.t + h.d - 1)).toHaveLength(0);
    }
    // Rows an easier chart plays are part of every harder one.
    const harder = map.charts[DIFFICULTIES[Math.min(3, DIFFICULTIES.indexOf(d) + 1)]];
    const times = new Set(harder.notes.map((n) => n.t));
    expect(notes.every((n) => times.has(n.t))).toBe(true);
    if (notes.length >= 60) {
      for (let lane = 0; lane < 4; lane++) {
        const share = notes.filter((n) => n.lane === lane).length / notes.length;
        expect(share).toBeGreaterThan(0.18);
        expect(share).toBeLessThan(0.32);
      }
    }
  }
}
