import type { DifficultyId, Lane } from '../types.ts';
import { clamp, type Rng } from './util.ts';

export interface Row {
  /** ms */
  t: number;
  measure: number;
  /** Position inside the measure, 0 to 47 (twelve per beat). */
  slot: number;
  size: 1 | 2 | 3;
  /** ms, 0 = tap. For chords only one of the notes is held. */
  hold: number;
  pitch: number;
  tonal: number;
}

/** Earlier measure that sounds like measure i, or -1. */
export type References = Int32Array;

interface Feel {
  /** Repeating a lane faster than this (ms) starts to feel bad. */
  jackGap: number;
  jackCost: number;
  /** Fast neighbours on one hand are discouraged below this gap. */
  handGap: number;
  handCost: number;
  /** Extra cost for using the hand that is already holding a note. */
  holdHandCost: number;
}

const FEEL: Record<DifficultyId, Feel> = {
  easy: { jackGap: 700, jackCost: 2.2, handGap: 420, handCost: 0.5, holdHandCost: 1.5 },
  normal: { jackGap: 480, jackCost: 4, handGap: 300, handCost: 0.6, holdHandCost: 0.8 },
  hard: { jackGap: 340, jackCost: 5, handGap: 190, handCost: 0.55, holdHandCost: 0.35 },
  expert: { jackGap: 280, jackCost: 6, handGap: 130, handCost: 0.45, holdHandCost: 0.2 },
};

/** Never repeat a lane faster than this, whatever the pattern says. */
const HARD_JACK_MS: Record<DifficultyId, number> = { easy: 320, normal: 230, hard: 170, expert: 140 };
export const RELEASE_GAP_MS = 80;

const MASKS = Array.from({ length: 15 }, (_, i) => i + 1);
const popcount = (m: number) => (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + ((m >> 3) & 1);
const BY_SIZE = [1, 2, 3].map((n) => MASKS.filter((m) => popcount(m) === n));
const CENTRE = Array.from({ length: 16 }, (_, m) => {
  let sum = 0;
  for (let l = 0; l < 4; l++) if (m & (1 << l)) sum += l;
  return m ? sum / popcount(m) : 1.5;
});

/** Lane orders that feel intentional under the fingers; used where the music gives no contour. */
const FIGURES: readonly (readonly number[])[] = [
  [0, 1, 2, 3], [3, 2, 1, 0], [0, 2, 1, 3], [3, 1, 2, 0], [0, 1, 2, 3, 2, 1],
  [3, 2, 1, 0, 1, 2], [1, 2, 0, 3], [2, 1, 3, 0], [0, 3, 1, 2], [0, 2, 0, 3, 1, 3],
];

interface State {
  cost: number;
  last: number[];
  free: number[];
  count: number[];
  recent: number[];
  mask: number;
  prevMask: number;
  /** Consecutive notes that only swapped between the same two lanes. */
  trill: number;
  parent: State | null;
}

export interface Placed {
  lane: Lane;
  hold: number;
}

const BEAM = 14;

/** Chooses lanes measure by measure with a small beam search over playability and musical costs. */
export function assignLanes(rows: Row[], refs: References, difficulty: DifficultyId, rng: Rng): Placed[][] {
  const feel = FEEL[difficulty];
  const hardJack = HARD_JACK_MS[difficulty];
  const masks = new Int32Array(rows.length);
  /** slot -> mask for every finished measure. */
  const done = new Map<number, { slots: Int32Array; figure: readonly number[] }>();
  const targets = pitchTargets(rows);

  let best: State = {
    cost: 0, last: [-1e9, -1e9, -1e9, -1e9], free: [-1e9, -1e9, -1e9, -1e9],
    count: [0, 0, 0, 0], recent: [0, 0, 0, 0], mask: 0, prevMask: 0, trill: 0, parent: null,
  };

  for (let from = 0; from < rows.length;) {
    const measure = rows[from].measure;
    let to = from;
    while (to < rows.length && rows[to].measure === measure) to++;
    const source = refs[measure] >= 0 ? done.get(refs[measure]) : undefined;
    const figure = source?.figure ?? FIGURES[Math.floor(rng() * FIGURES.length)];

    best.parent = null;
    let beam: State[] = [best];
    for (let i = from; i < to; i++) {
      const row = rows[i];
      const gap = i > 0 ? row.t - rows[i - 1].t : 1e9;
      const copy = source ? source.slots[row.slot] : 0;
      const next: State[] = [];
      for (const size of row.size === 3 ? [3, 2, 1] : row.size === 2 ? [2, 1] : [1]) {
        for (const s of beam) {
          for (const m of BY_SIZE[size - 1]) {
            const cost = place(s, m);
            if (cost < 1e6) next.push(advance(s, m, cost));
          }
        }
        // Smaller sizes are only a way out when held lanes leave no room.
        if (next.length > 0) break;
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
        let cost = 0;
        for (let l = 0; l < 4; l++) {
          if (!(m & (1 << l))) continue;
          if (row.t < s.free[l]) return 1e9;
          const since = row.t - s.last[l];
          if (since < hardJack) return 1e9;
          if (since < feel.jackGap) cost += feel.jackCost * (1 - since / feel.jackGap) + 0.25;
          const other = l ^ 1;
          if (gap < feel.handGap && s.last[other] === row.t - gap) cost += feel.handCost;
          if (s.free[other] > row.t) cost += feel.holdHandCost;
          const n = s.count[0] + s.count[1] + s.count[2] + s.count[3];
          const r = s.recent[0] + s.recent[1] + s.recent[2] + s.recent[3];
          cost += 3 * Math.max(-0.12, (s.count[l] + 2) / (n + 8) - 0.25);
          cost += 1.6 * ((s.recent[l] + 1) / (r + 4) - 0.25);
          // Repeating riffs would otherwise pile up on their favourite lanes.
          if (n > 24 && s.count[l] / n > 0.28) cost += 1.5;
          if (n > 24 && s.count[l] / n < 0.21) cost -= 1.5;
        }
        if (m === 3 || m === 12) cost += 0.45;

        if (copy !== 0) {
          // A riff heard before keeps its shape.
          const shared = popcount(copy & m);
          cost += 1.7 * (popcount(m) - Math.min(shared, popcount(m)));
          return cost;
        }

        const at = CENTRE[m], was = CENTRE[s.mask];
        const prev = i > 0 ? rows[i - 1] : undefined;
        const step = at - was;
        const clear = prev && gap < 1300 ? Math.min(row.tonal, prev.tonal) : 0;
        if (prev && clear > 0.3) {
          const d = row.pitch - prev.pitch;
          if (d > 0.7) cost += clear * (step > 0 ? 0.05 * Math.abs(step - clamp(d / 4, 1, 3)) : 0.9);
          else if (d < -0.7) cost += clear * (step < 0 ? 0.05 * Math.abs(step - clamp(d / 4, -3, -1)) : 0.9);
          else cost += clear * 0.15 * Math.abs(step);
        } else {
          const want = figure[(i - from) % figure.length];
          if (!(m & (1 << want))) cost += 0.55;
        }
        cost += 0.14 * Math.abs(at - targets[i]) * (0.4 + 0.6 * row.tonal);
        if (m === s.prevMask && gap < 260 && s.trill >= 3) cost += 0.5 * (s.trill - 2);
        return cost;
      }

      function advance(s: State, m: number, cost: number): State {
        const n: State = {
          cost: s.cost + cost, last: s.last.slice(), free: s.free.slice(), count: s.count.slice(),
          recent: s.recent.map((v) => v * 0.94), mask: m, prevMask: s.mask,
          trill: m === s.prevMask ? s.trill + 1 : 0, parent: s,
        };
        const heldLane = row.hold > 0 ? holdLane(m) : -1;
        for (let l = 0; l < 4; l++) {
          if (!(m & (1 << l))) continue;
          n.last[l] = row.t;
          n.free[l] = l === heldLane ? row.t + row.hold + RELEASE_GAP_MS : -1e9;
          n.count[l]++;
          n.recent[l]++;
        }
        return n;
      }
    }

    best = beam[0];
    const slots = new Int32Array(48);
    for (let i = to - 1, s: State | null = best; i >= from && s; i--, s = s.parent) {
      masks[i] = s.mask;
      slots[rows[i].slot] = s.mask;
    }
    done.set(measure, { slots, figure });
    from = to;
  }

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

/** Within a chord the outer finger holds, which leaves the stronger inner fingers free. */
function holdLane(mask: number): number {
  for (const l of [0, 3, 1, 2]) if (mask & (1 << l)) return l;
  return -1;
}

/** Where a note sits between the lowest and highest pitch of its phrase, as a lane position. */
function pitchTargets(rows: Row[]): Float32Array {
  const out = new Float32Array(rows.length);
  let a = 0, b = 0;
  for (let i = 0; i < rows.length; i++) {
    while (rows[a].t < rows[i].t - 3000) a++;
    while (b < rows.length && rows[b].t <= rows[i].t + 3000) b++;
    let lo = Infinity, hi = -Infinity;
    for (let j = a; j < b; j++) {
      if (rows[j].tonal < 0.3 && rows[i].tonal >= 0.3) continue;
      lo = Math.min(lo, rows[j].pitch);
      hi = Math.max(hi, rows[j].pitch);
    }
    out[i] = hi - lo > 1 ? (3 * (rows[i].pitch - lo)) / (hi - lo) : 1.5;
  }
  return out;
}
