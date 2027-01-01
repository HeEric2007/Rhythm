import type { DifficultyId, Lane } from '../types.ts';
import { moveCost } from './moves.ts';
import { clamp, type Rng } from './util.ts';

export interface Row {
  /** ms */
  t: number;
  /** Beats since the row before. */
  beats: number;
  size: 1 | 2 | 3;
  /** ms, 0 = tap. For chords only one of the notes is held. */
  hold: number;
  pitch: number;
  tonal: number;
}

/** Never repeat a lane faster than this, whatever the pattern says. */
export const JACK_MS: Record<DifficultyId, number> = { easy: 420, normal: 300, hard: 165, expert: 140 };
/** Longest run on one lane, the anchor every ranking guide warns about. */
export const ANCHOR: Record<DifficultyId, number> = { easy: 2, normal: 2, hard: 3, expert: 4 };
export const RELEASE_GAP_MS = 80;

const popcount = (m: number) => (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + ((m >> 3) & 1);
export const BY_SIZE = [1, 2, 3].map((n) => Array.from({ length: 15 }, (_, i) => i + 1).filter((m) => popcount(m) === n));
const CENTRE = Array.from({ length: 16 }, (_, m) => {
  let sum = 0;
  for (let l = 0; l < 4; l++) if (m & (1 << l)) sum += l;
  return m ? sum / popcount(m) : 1.5;
});

interface State {
  cost: number;
  last: number[];
  free: number[];
  /** Notes per lane so far, and the same fading out over about 15 rows. */
  count: number[];
  recent: number[];
  /** Rows in a row that used the lane, or skipped it only once. */
  anchor: number[];
  mask: number;
  prevMask: number;
  /** Consecutive rows that went back to the lanes before last. */
  trill: number;
  parent: State | null;
}

export interface Placed {
  lane: Lane;
  hold: number;
}

const BEAM = 16;

/**
 * Chooses lanes with a beam search. The backbone is how ranked charts move (`moveCost`) with noise that turns
 * the search into a draw from that distribution; melody, balance and comfort push it one way or the other.
 */
export function assignLanes(rows: Row[], difficulty: DifficultyId, rng: Rng): Placed[][] {
  const jack = JACK_MS[difficulty], most = ANCHOR[difficulty];
  const noise = new Float64Array(16);
  let beam: State[] = [{
    cost: 0, last: [-1e9, -1e9, -1e9, -1e9], free: [-1e9, -1e9, -1e9, -1e9], count: [0, 0, 0, 0],
    recent: [0, 0, 0, 0], anchor: [0, 0, 0, 0], mask: 0, prevMask: 0, trill: 0, parent: null,
  }];

  rows.forEach((row, i) => {
    const prev = i > 0 ? rows[i - 1] : undefined;
    for (let m = 1; m < 16; m++) noise[m] = Math.log(-Math.log(rng() * 0.999998 + 1e-6));
    const next: State[] = [];
    // Smaller sizes are only a way out when held lanes leave no room.
    for (let size = row.size; size > 0 && next.length === 0; size--) {
      for (const s of beam) {
        for (const m of BY_SIZE[size - 1]) {
          const cost = place(s, m);
          if (cost < 1e6) next.push(advance(s, m, cost));
        }
      }
    }
    if (next.length === 0) {
      // Everything is held or too recent: keep the lane that has rested longest.
      const s = beam[0];
      let l = 0;
      for (let q = 1; q < 4; q++) if (Math.max(s.free[q], s.last[q]) < Math.max(s.free[l], s.last[l])) l = q;
      next.push(advance(s, 1 << l, 10));
    }
    next.sort((a, b) => a.cost - b.cost);
    beam = next.slice(0, BEAM);

    function place(s: State, m: number): number {
      let cost = NOISE * noise[m] + (s.mask ? moveCost(difficulty, row.beats, s.mask, m) : 0);
      const n = s.count[0] + s.count[1] + s.count[2] + s.count[3];
      const r = s.recent[0] + s.recent[1] + s.recent[2] + s.recent[3];
      for (let l = 0; l < 4; l++) {
        if (!(m & (1 << l))) continue;
        if (row.t < s.free[l] || row.t - s.last[l] < jack) return 1e9;
        if (s.anchor[l] >= most && row.beats < 0.6) cost += 2.5;
        if (s.free[l ^ 1] > row.t) cost += 0.5;
        cost += 6 * ((s.count[l] + 4) / (n + 16) - 0.25) + 2 * ((s.recent[l] + 1) / (r + 4) - 0.25);
      }
      if (m === s.prevMask && s.mask !== m && row.beats < 0.6) cost += 0.25 + 0.6 * Math.max(0, s.trill - 1);

      // A clear melody runs to the right when it rises and to the left when it falls.
      if (prev && row.beats < 2.1 && popcount(m) === 1 && popcount(s.mask) === 1) {
        const clear = Math.min(row.tonal, prev.tonal);
        const d = row.pitch - prev.pitch, step = CENTRE[m] - CENTRE[s.mask];
        if (clear > 0.35 && Math.abs(d) > 0.7) {
          cost += clear * (step * d > 0 ? 0.12 * Math.abs(Math.abs(step) - clamp(Math.abs(d) / 4, 1, 3)) : 1.3);
        }
      }
      return cost;
    }

    function advance(s: State, m: number, cost: number): State {
      const n: State = {
        cost: s.cost + cost, last: s.last.slice(), free: s.free.slice(), count: s.count.slice(),
        recent: s.recent.map((v) => v * 0.94), anchor: s.anchor.slice(), mask: m, prevMask: s.mask,
        trill: m === s.prevMask && s.mask !== m ? s.trill + 1 : 0, parent: s,
      };
      const held = row.hold > 0 ? holdLane(m) : -1;
      for (let l = 0; l < 4; l++) {
        if (!(m & (1 << l))) {
          if (!(s.mask & (1 << l))) n.anchor[l] = 0;
          continue;
        }
        n.last[l] = row.t;
        n.free[l] = l === held ? row.t + row.hold + RELEASE_GAP_MS : -1e9;
        n.count[l]++;
        n.recent[l]++;
        n.anchor[l]++;
      }
      return n;
    }
  });

  const masks = new Int32Array(rows.length);
  for (let i = rows.length - 1, s: State | null = beam[0]; i >= 0 && s; i--, s = s.parent) masks[i] = s.mask;
  const free = [-1e9, -1e9, -1e9, -1e9];
  return rows.map((row, i) => {
    const held = row.hold > 0 ? holdLane(masks[i]) : -1;
    const out: Placed[] = [];
    for (let l = 0; l < 4; l++) {
      if (!(masks[i] & (1 << l)) || row.t < free[l]) continue;
      out.push({ lane: l as Lane, hold: l === held ? row.hold : 0 });
      free[l] = l === held ? row.t + row.hold + RELEASE_GAP_MS : -1e9;
    }
    return out;
  });
}

/** Full strength would copy the counted moves exactly; a little less keeps to the common ones. */
const NOISE = 0.8;

/** Within a chord the outer finger holds, which leaves the stronger inner fingers free. */
function holdLane(mask: number): number {
  for (const l of [0, 3, 1, 2]) if (mask & (1 << l)) return l;
  return -1;
}
