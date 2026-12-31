import type { Onset } from './onsets.ts';
import type { BeatGrid } from './tempo.ts';
import { clamp, percentile } from './util.ts';

/** Slots per beat: divisible by 4 (sixteenths) and 3 (triplets). */
export const SLOTS = 12;
export const PER_MEASURE = SLOTS * 4;

export interface Candidate {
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

export interface Measure {
  start: number;
  length: number;
  items: Candidate[];
  /** 0 (quiet) to 1 (chorus). */
  energy: number;
}

export function snapToGrid(onsets: Onset[], grid: BeatGrid, duration: number): Measure[] {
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

  const spots = placed.map((p) => {
    const div = ternary[p.m] ? 3 : 4;
    const tick = nearest(p.u, div);
    const at = beatAt(p.beat) + (div === 3 ? tick / 3 : straight(tick)) * p.gap;
    const late = p.o.time - at;
    return { slot: (tick * SLOTS) / div, at, late, near: Math.abs(late) <= Math.min(0.036, (0.42 * p.gap) / div) };
  });
  const follow = looseness(placed.map((p) => p.o), spots);

  const byKey = new Map<number, Candidate>();
  placed.forEach((p, i) => {
    const s = spots[i];
    let { slot } = s, t = s.at + follow[i] * s.late;
    if (!s.near) {
      // A clear hit between the usual positions (a fast roll, a freely played phrase) keeps its own time.
      if (p.o.strength < OFF_GRID_TIGHT + follow[i] * (OFF_GRID_LOOSE - OFF_GRID_TIGHT)) return;
      slot = Math.round(p.u * SLOTS);
      t = p.o.time;
    }
    if (t < 0 || t > duration) return;
    // In sequenced music, falling exactly on the grid is evidence that a faint sound is a real note.
    const sure = s.near ? (1 - follow[i]) * Math.exp(-((s.late / 0.009) ** 2)) : 0;
    const strength = p.o.strength * (1 + sure * (1 / p.o.heard - 1));
    const key = (p.beat - origin) * SLOTS + slot;
    const old = byKey.get(key);
    const c: Candidate = {
      t, measure: Math.floor(key / PER_MEASURE), slot: key % PER_MEASURE,
      strength, low: p.o.low, mid: p.o.mid, high: p.o.high,
      pitch: p.o.pitch, tonal: p.o.tonal, sustain: p.o.sustain,
    };
    if (old) {
      const top = old.strength >= c.strength ? old : c;
      byKey.set(key, {
        ...top, low: Math.max(old.low, c.low), mid: Math.max(old.mid, c.mid), high: Math.max(old.high, c.high),
        sustain: Math.max(old.sustain, c.sustain),
      });
    } else byKey.set(key, c);
  });
  for (const [, c] of [...byKey].sort((a, z) => a[0] - z[0])) measures[c.measure]?.items.push(c);
  // Played timing may swap two neighbours that share almost the same moment.
  for (const m of measures) m.items.sort((a, z) => a.t - z.t);
  return measures;
}

/** What a hit between the usual positions needs: sequenced music hardly has any, played music does. */
const OFF_GRID_TIGHT = 0.7, OFF_GRID_LOOSE = 0.4;

/**
 * 0 where the music sits on the grid (sequenced, so the grid is more exact than any measurement) to
 * 1 where people play around it. There the notes have to follow the attacks that are heard.
 */
function looseness(onsets: Onset[], spots: { late: number; near: boolean }[]): Float64Array {
  const out = new Float64Array(onsets.length);
  const looseBy = (off: number[]) => clamp((percentile(off, 0.5) - TIGHT) / TIGHT, 0, 1);
  const song = looseBy(spots.flatMap((s, i) => (s.near && onsets[i].strength > 0.35 ? [Math.abs(s.late)] : [])));
  let a = 0, b = 0;
  for (let i = 0; i < onsets.length; i++) {
    while (onsets[a].time < onsets[i].time - 8) a++;
    while (b < onsets.length && onsets[b].time <= onsets[i].time + 8) b++;
    const off: number[] = [];
    for (let k = a; k < b; k++) if (onsets[k].strength > 0.35 && spots[k].near) off.push(Math.abs(spots[k].late));
    out[i] = off.length < 8 ? song : looseBy(off);
  }
  return out;
}

/** Measuring an attack in sequenced music scatters by about 2 ms; more than this is played. */
const TIGHT = 0.003;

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
