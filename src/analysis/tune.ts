import { DIFFICULTIES, type Beatmap, type Chart, type ChartTune, type DifficultyId, type Lane, type Note } from '../types.ts';
import { ACCENTS, rank } from './accents.ts';
import { round2 } from './chart.ts';
import { PER_MEASURE, SLOTS } from './grid.ts';
import { HOLDS } from './holds.ts';
import { ANCHOR, BY_SIZE, JACK_MS, RELEASE_GAP_MS } from './lanes.ts';
import { moveCost } from './moves.ts';
import { RHYTHM, weightOf } from './rhythm.ts';
import { starRating } from './stars.ts';
import { clamp, lastAtOrBefore } from './util.ts';

/** Everything that sounds at one moment. */
interface Row {
  /** ms */
  t: number;
  /** Beats since the first downbeat. */
  beat: number;
  /** Position in the bar, 0 to 47. */
  slot: number;
  /** Lanes as made, as a bit mask; 0 for a row that was not in the chart. */
  lanes: number;
  size: number;
  /** ms, 0 = taps only. One note of a row is held at most. */
  hold: number;
  /** Lane the hold was made for, or -1. */
  holdLane: number;
  /** Place in the chart as made, or -1. */
  index: number;
  /** How much the music leans on this moment. */
  weight: number;
}

/** Share of the rows that stays at one step and two steps down. */
const KEEP = [0.75, 0.5];
/** Share of what the next harder chart has more that is added at one step and two steps up. */
const ADD = [0.5, 1];
/** What a step up should bring at least, as a share of the chart, when the harder chart has little more to give. */
const LEAST_MORE = [0.15, 0.3];
/** Rows are dropped and added in stretches of four bars, so that quiet parts do not run empty first. */
const WINDOW_BEATS = 16;
/** Below this loudness there is nothing to play along to. */
const SILENCE = 0.06;

/** The charts that `tune` starts from, or null when the song has none of that kind (yet). */
export const followed = (song: Beatmap, tune: ChartTune): Beatmap['charts'] | null =>
  (tune.follow ? song.follow?.[tune.follow]?.charts : song.charts) ?? null;

/**
 * Changes the amounts in a chart without making anything up: fewer notes leaves out what the music leans on least,
 * more notes come from the harder charts of the same song and then from its beats. Lanes stay as they were made,
 * except where that would break the rules the generator follows.
 */
export function tuneChart(song: Beatmap, difficulty: DifficultyId, tune: ChartTune): Chart {
  const beatmap = tune.follow ? { ...song, charts: followed(song, tune) ?? song.charts } : song;
  const made = beatmap.charts[difficulty];
  if ((!tune.notes && !tune.holds && !tune.chords) || !made.notes.length) return made;
  const grid = new SongGrid(beatmap, difficulty);

  let rows = grid.rowsOf(made);
  if (tune.notes < 0) rows = fewerRows(rows, KEEP[-tune.notes - 1]);
  if (tune.notes > 0) rows = moreRows(rows, grid, tune.notes);
  if (tune.chords) tuneChords(rows, grid, tune.chords);
  tuneHolds(rows, grid, tune.holds);

  const notes = layOut(rows, difficulty);
  const span = notes.length > 1 ? (notes[notes.length - 1].t - notes[0].t) / 1000 : 0;
  return { difficulty, notes, stars: round2(starRating(notes)), nps: round2(span > 0 ? notes.length / Math.max(1, span) : notes.length) };
}

/** What the beatmap knows about the music behind a chart. */
class SongGrid {
  readonly difficulty: DifficultyId;
  /** Charts above this one, the next one first. */
  readonly harder: Chart[];
  private readonly map: Beatmap;
  /** Times of the rows of every other chart, with the most notes any of them plays there. */
  private readonly played = new Map<number, { charts: number; most: number }>();

  constructor(map: Beatmap, difficulty: DifficultyId) {
    this.map = map;
    this.difficulty = difficulty;
    const at = DIFFICULTIES.indexOf(difficulty);
    this.harder = DIFFICULTIES.slice(at + 1).map((d) => map.charts[d]);
    for (const d of DIFFICULTIES) {
      const sizes = new Map<number, number>();
      for (const n of map.charts[d].notes) sizes.set(n.t, (sizes.get(n.t) ?? 0) + 1);
      for (const [t, size] of sizes) {
        const p = this.played.get(t);
        if (p) { p.charts++; p.most = Math.max(p.most, size); }
        else this.played.set(t, { charts: 1, most: size });
      }
    }
  }

  get beatTimes(): readonly number[] {
    return this.map.beats;
  }

  /** ms per beat around `t`. */
  beatAt(t: number): number {
    const { beats } = this.map;
    const b = clamp(lastAtOrBefore(beats, t), 0, beats.length - 2);
    return Math.max(1, beats[b + 1] - beats[b]);
  }

  /** 0 to 1. */
  loudness(t: number): number {
    const { energy, durationMs } = this.map;
    return energy[clamp(Math.floor((t / durationMs) * energy.length), 0, energy.length - 1)] ?? 1;
  }

  row(t: number): Row {
    const { beats, downbeat } = this.map;
    const b = clamp(lastAtOrBefore(beats, t + 1), 0, beats.length - 2);
    const beat = b - downbeat + (t - beats[b]) / this.beatAt(t);
    const slot = ((Math.round(beat * SLOTS) % PER_MEASURE) + PER_MEASURE) % PER_MEASURE;
    // The easier charts kept the strongest sounds, and chords mark the drums, so both say what matters.
    const { charts = 0, most = 1 } = this.played.get(t) ?? {};
    const weight = weightOf(slot, RHYTHM[this.difficulty].weight) + 0.3 * charts + 0.2 * (most - 1) + 0.3 * this.loudness(t);
    return { t, beat, slot, lanes: 0, size: 1, hold: 0, holdLane: -1, index: -1, weight };
  }

  rowsOf(chart: Chart): Row[] {
    const rows: Row[] = [];
    for (const n of chart.notes) {
      let row = rows[rows.length - 1];
      if (row?.t !== n.t) rows.push((row = { ...this.row(n.t), size: 0, index: rows.length }));
      row.lanes |= 1 << n.lane;
      row.size++;
      if (n.d > row.hold) { row.hold = n.d; row.holdLane = n.lane; }
    }
    return rows;
  }
}

function windows(rows: Row[]): Map<number, Row[]> {
  const out = new Map<number, Row[]>();
  for (const row of rows) {
    const w = Math.floor((row.beat + 0.01) / WINDOW_BEATS);
    const part = out.get(w);
    if (part) part.push(row);
    else out.set(w, [row]);
  }
  return out;
}

const strongestFirst = (a: Row, b: Row): number => b.weight - a.weight || a.t - b.t;
const byTime = (a: Row, b: Row): number => a.t - b.t;

function fewerRows(rows: Row[], share: number): Row[] {
  const out: Row[] = [];
  let owed = 0;
  for (const part of windows(rows).values()) {
    owed += part.length * share;
    const count = Math.round(owed);
    owed -= count;
    out.push(...part.sort(strongestFirst).slice(0, count));
  }
  return (out.length ? out : [[...rows].sort(strongestFirst)[0]]).sort(byTime);
}

/** The row whose hold is still running at `t`, looking back from row `i`; -1 if there is none. */
function holdOver(rows: Row[], i: number, t: number): number {
  for (let k = i; k >= 0 && t - rows[k].t < LONGEST_HOLD; k--) if (rows[k].t + rows[k].hold > t + 1) return k;
  return -1;
}
/** Four beats at 40 BPM: no hold is longer. */
const LONGEST_HOLD = 6000;

/** Faster than this, hitting a lane twice in a row is a jack. */
const QUICK_MS = 250;

/** Whether every row can have lanes of its own from row `i` until its hold has ended, without a new jack. */
function fits(rows: Row[], i: number, difficulty: DifficultyId): boolean {
  const jack = JACK_MS[difficulty];
  const end = rows[i].t + Math.max(jack, QUICK_MS, rows[i].hold + RELEASE_GAP_MS);
  for (let k = i; k < rows.length && (k === i || rows[k].t < end); k++) {
    const { t, size } = rows[k];
    /** Lanes this row has to keep away from: of the row before, and of everything too recent or still held. */
    let before = 0, taken = 0;
    for (let j = k - 1; j >= 0 && t - rows[j].t < LONGEST_HOLD; j--) {
      const gap = t - rows[j].t;
      const held = rows[j].hold && gap < rows[j].hold + RELEASE_GAP_MS ? 1 : 0;
      before += j === k - 1 && gap < QUICK_MS ? rows[j].size : held;
      taken += gap < jack ? rows[j].size : held;
    }
    if (size + Math.max(before, taken) > 4) return false;
  }
  return true;
}

function moreRows(rows: Row[], song: SongGrid, step: number): Row[] {
  const out = [...rows];
  const times = rows.map((r) => r.t);
  const { harder, difficulty } = song;
  const wanted = Math.ceil(rows.reduce((sum, r) => sum + r.size, 0) * LEAST_MORE[step - 1]);
  const { inside } = HOLDS[difficulty];
  // These rows come from harder charts, so they may be as close as the next one allows.
  const gap = RHYTHM[harder[0]?.difficulty ?? difficulty].minGap - 0.5;
  const add = (candidates: Row[], count: number): number => {
    let added = 0;
    for (const row of candidates) {
      if (added >= count) break;
      const i = lastAtOrBefore(times, row.t);
      if ((i >= 0 && row.t - out[i].t < gap) || (i + 1 < out.length && out[i + 1].t - row.t < gap)) continue;
      // A sound that is held leaves no room for more than the difficulty allows.
      const held = holdOver(out, i, row.t);
      if (held >= 0 && (i - held >= inside || (out[held + inside]?.t ?? Infinity) < out[held].t + out[held].hold - 1)) continue;
      out.splice(i + 1, 0, row);
      if (fits(out, i + 1, difficulty)) {
        times.splice(i + 1, 0, row.t);
        added++;
      } else out.splice(i + 1, 1);
    }
    return added;
  };

  let added = 0;
  const known = new Set(rows.map((r) => r.t));
  harder.forEach((chart, i) => {
    const fresh = song.rowsOf(chart).filter((r) => !known.has(r.t)).map((r) => ({ ...r, lanes: 0, size: 1, hold: 0, holdLane: -1, index: -1 }));
    if (i > 0 && added >= wanted) return;
    let owed = 0;
    for (const part of windows(fresh).values()) {
      owed += i === 0 ? part.length * ADD[step - 1] : Math.min(part.length, ((wanted - added) * part.length) / fresh.length);
      const count = Math.round(owed);
      owed -= count;
      added += add(part.sort(strongestFirst), count);
    }
  });
  if (added >= wanted) return out;

  // Nothing harder is left to borrow from: play the beats that were left out...
  const first = rows[0].t, last = rows[rows.length - 1].t;
  const beats = song.beatTimes.map((t) => round2(t)).filter((t) => t > first && t < last && song.loudness(t) > SILENCE).map((t) => song.row(t));
  added += add(beats.sort(strongestFirst), wanted - added);
  // ...and then hit the strongest ones with one more finger.
  double(out, song, wanted - added, step);
  return out;
}

/** Adds up to `count` notes to the rows the music leans on most, under the limits for chords of this difficulty.
 *  At two steps they may also be twice as close together. */
function double(rows: Row[], song: SongGrid, count: number, step: number): void {
  const { extra, most, room } = ACCENTS[song.difficulty];
  const order = rows.map((row, i) => ({ row, i })).sort((a, b) => strongestFirst(a.row, b.row));
  for (let size = 1; size < most; size++) {
    for (const { row, i } of order) {
      if (count <= 0) return;
      if (row.size !== size || !extra[rank(row.slot)]) continue;
      const near = (other?: Row): boolean => !!other && other.size > 1 && Math.abs(other.t - row.t) < (room / step) * song.beatAt(row.t);
      if (size === 1 && (near(rows[i - 1]) || near(rows[i + 1]))) continue;
      row.size++;
      if (fits(rows, i, song.difficulty)) count--;
      else row.size--;
    }
  }
}

function tuneChords(rows: Row[], song: SongGrid, step: number): void {
  const extra = rows.reduce((sum, r) => sum + r.size - 1, 0);
  if (step > 0) return double(rows, song, Math.ceil(Math.max(extra * 0.5, rows.length * 0.08)) * step, step);
  let drop = step === -2 ? extra : Math.ceil(extra / 2);
  // Thirds go before seconds, weak ones first.
  for (let size = Math.max(...rows.map((r) => r.size)); size > 1; size--) {
    for (const row of [...rows].sort((a, b) => strongestFirst(b, a))) {
      if (drop <= 0) return;
      if (row.size !== size) continue;
      row.size--;
      drop--;
    }
  }
}

/** Also runs without a step, because added rows may have landed inside a hold. */
function tuneHolds(rows: Row[], song: SongGrid, step: number): void {
  const { share, least, inside } = HOLDS[song.difficulty];
  const leastAt = (t: number): number => Math.max(least * song.beatAt(t), 240) - 12;
  /** The longest a hold may be that starts at row i, ending with a later row or on a half beat. */
  const roomAt = (i: number): number => {
    const { t } = rows[i];
    const beat = song.beatAt(t);
    const over = rows[i + inside + 1];
    const end = Math.min(over?.t ?? Infinity, t + 4 * beat, rows[rows.length - 1].t);
    if (over && end === over.t) return end - t;
    return Math.floor((end - t) / (beat / 2) + 0.05) * (beat / 2);
  };
  const shorten = (row: Row, to: number): void => {
    row.hold = to >= leastAt(row.t) ? to : 0;
  };

  if (step === -2) rows.forEach((r) => (r.hold = 0));
  if (step === -1) {
    const held = rows.filter((r) => r.hold).sort((a, b) => b.hold - a.hold || a.t - b.t);
    held.forEach((r, i) => {
      const half = song.beatAt(r.t) / 2;
      shorten(r, i < held.length / 2 ? Math.min(r.hold, Math.max(half * Math.floor((r.hold * 0.67) / half + 0.05), leastAt(r.t))) : 0);
    });
  }
  rows.forEach((r, i) => {
    if (r.hold && rows[i + inside + 1] && r.t + r.hold > rows[i + inside + 1].t) shorten(r, roomAt(i));
  });
  if (step <= 0) return;

  const count = rows.reduce((sum, r) => sum + r.size, 0);
  const have = rows.filter((r) => r.hold).length;
  const goal = Math.max(Math.round(count * share * (1 + 0.8 * step)), Math.round(have * (1 + 0.4 * step)), have + step);
  /** One held sound at a time, as the generator does it, and only where the other notes still find a lane. */
  const lengthen = (i: number, to: number): boolean => {
    const row = rows[i], old = row.hold;
    const over = holdOver(rows, i - 1, row.t) >= 0;
    for (let k = i + 1; k < rows.length && rows[k].t < row.t + to - 1; k++) if (rows[k].hold) return false;
    row.hold = to;
    if (!over && fits(rows, i, song.difficulty)) return true;
    row.hold = old;
    return false;
  };
  // Where no chart of the song has anything new, the sound before it has the time to ring.
  const times = rows.map((r, i) => ({ r, i, room: roomAt(i) })).filter(({ r, room }) => room >= leastAt(r.t) && song.loudness(r.t + room) > SILENCE);
  const score = ({ r, room }: (typeof times)[number]): number => Math.min(4, room / song.beatAt(r.t)) + 0.5 * r.weight;
  times.sort((a, b) => score(b) - score(a) || a.i - b.i);
  let holds = have;
  for (const { r, i, room } of times) if (holds < goal && !r.hold && lengthen(i, room)) holds++;
  if (step === 2) for (const { r, i, room } of times) if (r.hold && room > r.hold) lengthen(i, room);
}

/**
 * Gives every row its lanes: the ones it was made with wherever that is allowed, and otherwise the most natural move
 * from the row before. What the generator never does, two quick hits on one lane above all, is not done here either.
 */
function layOut(rows: Row[], difficulty: DifficultyId): Note[] {
  const jack = JACK_MS[difficulty] - 0.5;
  const notes: Note[] = [];
  const last = [-1e9, -1e9, -1e9, -1e9], free = [-1e9, -1e9, -1e9, -1e9], run = [0, 0, 0, 0], count = [0, 0, 0, 0];
  /** Whether the last note of a lane is where it was made. */
  const own = [false, false, false, false];
  let before = 0;

  rows.forEach((row, i) => {
    const beats = i ? row.beat - rows[i - 1].beat : 4;
    /** Lanes the next rows were made for. Leaving those alone keeps one change from causing many. */
    let soon = 0;
    for (let k = i + 1; k < rows.length && rows[k].t - row.t < jack; k++) soon |= rows[k].lanes;
    /** These two rows follow each other in the chart as made, so whatever they do together is fine. */
    const asMade = i > 0 && row.index > 0 && rows[i - 1].index === row.index - 1 && before === rows[i - 1].lanes;
    const total = count[0] + count[1] + count[2] + count[3];

    const costOf = (m: number): number => {
      let cost = before ? 0.6 * moveCost(difficulty, beats, before, m) : 0;
      for (let l = 0; l < 4; l++) {
        const bit = 1 << l;
        if (row.lanes & bit && !(m & bit)) cost += 3;
        if (!(m & bit)) continue;
        if (row.t < free[l] || (row.t - last[l] < jack && !(row.lanes & bit && own[l]))) return Infinity;
        if (before & bit && !asMade) cost += beats < 0.6 ? 6 : run[l] >= ANCHOR[difficulty] && beats < 1.1 ? 4 : 0;
        if (!(row.lanes & bit) && soon & bit) cost += 1.5;
        if (!asMade) cost += 8 * ((count[l] + 4) / (total + 16) - 0.25);
      }
      return cost;
    };

    let lanes = 0;
    for (let size = Math.min(3, row.size); size > 0 && !lanes; size--) {
      let best = Infinity;
      for (const m of BY_SIZE[size - 1]) {
        const cost = costOf(m);
        if (cost < best) { best = cost; lanes = m; }
      }
    }
    // Every lane is held or too recent, so there is no room for this one.
    if (!lanes) return;
    const held = !row.hold ? -1 : row.holdLane >= 0 && lanes & (1 << row.holdLane) ? row.holdLane : [0, 3, 1, 2].find((l) => lanes & (1 << l))!;
    for (let l = 0; l < 4; l++) {
      if (!(lanes & (1 << l))) {
        if (!(before & (1 << l))) run[l] = 0;
        continue;
      }
      const d = l === held ? round2(row.hold) : 0;
      notes.push({ t: row.t, lane: l as Lane, d });
      last[l] = row.t;
      own[l] = !!(row.lanes & (1 << l));
      free[l] = d ? row.t + d + RELEASE_GAP_MS : -1e9;
      run[l]++;
      count[l]++;
    }
    before = lanes;
  });
  return notes;
}
