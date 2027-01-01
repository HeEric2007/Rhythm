import { createRng } from '../analysis/util.ts';
import { LANES } from '../types.ts';
import type { Chart, Lane, ModId, Note } from '../types.ts';

/** Two notes in one lane closer than this are a strain. */
const JACK_MS = 300;
/** Time a finger needs between letting go of a long note and the next one. */
const RELEASE_MS = 80;

/** The mods that change the notes. The others only change how they are shown or judged. */
export function applyMods(chart: Chart, mods: readonly ModId[], seed: number): Chart {
  let { notes } = chart;
  if (mods.includes('nolongs')) notes = notes.map((n) => (n.d ? { ...n, d: 0 } : n));
  if (mods.includes('mirror')) notes = inOrder(notes.map((n) => ({ ...n, lane: (LANES - 1 - n.lane) as Lane })));
  if (mods.includes('random')) notes = shuffleLanes(notes, seed);
  return notes === chart.notes ? chart : { ...chart, notes };
}

const inOrder = (notes: Note[]): Note[] => notes.sort((a, b) => a.t - b.t || a.lane - b.lane);

const ORDERS: readonly (readonly number[])[] = [0, 1, 2, 3].flatMap((a) =>
  [0, 1, 2, 3].filter((b) => b !== a).flatMap((b) => {
    const [c, d] = [0, 1, 2, 3].filter((l) => l !== a && l !== b);
    return [[a, b, c, d], [a, b, d, c]];
  }),
);

/**
 * Swaps the four lanes around again and again. All lanes move together, so chords keep their size and
 * nothing collides; and they only move when no note comes sooner after the one before it in its new lane
 * than in its old one, or than is comfortable. Staying put always passes, so there is always a way on.
 */
export function shuffleLanes(notes: readonly Note[], seed: number): Note[] {
  const rng = createRng(seed);
  const pick = (): readonly number[] => ORDERS[Math.floor(rng() * ORDERS.length)];
  /** Index of the next note per old lane, and for every note the one after it in its lane. */
  const next = new Int32Array(LANES).fill(-1);
  const after = new Int32Array(notes.length).fill(-1);
  for (let i = notes.length - 1; i >= 0; i--) {
    after[i] = next[notes[i].lane];
    next[notes[i].lane] = i;
  }
  const empty = (): number[] => [-Infinity, -Infinity, -Infinity, -Infinity];
  const old = { head: empty(), end: empty() };
  const now = { head: empty(), end: empty() };

  const fits = (order: readonly number[], current: readonly number[]): boolean => {
    for (let lane = 0; lane < LANES; lane++) {
      const to = order[lane];
      if (next[lane] < 0 || to === current[lane]) continue;
      const { t } = notes[next[lane]];
      if (t - now.head[to] < Math.min(JACK_MS, t - old.head[lane])) return false;
      if (t - now.end[to] < Math.min(RELEASE_MS, t - old.end[lane])) return false;
    }
    return true;
  };

  let order = pick();
  const out: Note[] = [];
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    if (i > 0 && n.t > notes[i - 1].t) {
      for (let tries = 0; tries < 12; tries++) {
        const wanted = pick();
        if (!fits(wanted, order)) continue;
        order = wanted;
        break;
      }
    }
    const to = order[n.lane];
    out.push({ ...n, lane: to as Lane });
    old.head[n.lane] = now.head[to] = n.t;
    old.end[n.lane] = now.end[to] = n.t + n.d;
    next[n.lane] = after[i];
  }
  return inOrder(out);
}
