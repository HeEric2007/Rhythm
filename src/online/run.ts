import { starRating } from '../analysis/stars.ts';
import { pointsFor } from '../game/points.ts';
import { countsAsBest } from '../game/mode.ts';
import { applyMods } from '../game/mods.ts';
import { judgeReplay, PAUSED, RULES, type Replay } from '../game/replay.ts';
import { DIFFICULTIES, MODS, type Chart, type DifficultyId, type Lane, type Note, type PlayMode, type PlayResult } from '../types.ts';

/**
 * A run on its way to the leaderboards: the notes of the chart as it was made and every key press. There is no score
 * in it, because the server works that out itself. Used by both sides, and everything that comes in is checked.
 */
export interface SentRun {
  song: string;
  difficulty: DifficultyId;
  beatmapVersion: number;
  level: number;
  mode: PlayMode;
  notes: PackedNotes;
  times: Float64Array<ArrayBuffer>;
  kinds: Uint8Array<ArrayBuffer>;
}

/** Notes as they are sent and stored. */
export interface PackedNotes {
  count: number;
  bytes: Uint8Array<ArrayBuffer>;
}

/** Songs that everyone has. What players open from their own files is nobody's business. */
export const isPublicSong = (id: string): boolean => /^(demo|yt:[\w-]{11})$/.test(id);

const MAGIC = 0x5952;
const FORMAT = 1;
const HEAD = 32;
const MAX_NOTES = 10_000;
const MAX_EVENTS = 40_000;
const MAX_TIME_MS = 3_600_000;
/** Room for the longest of everything. */
export const MAX_RUN_BYTES = HEAD + 9 * MAX_EVENTS + 8 * MAX_NOTES + 16;
/** Times in charts have two decimals. */
const TICKS = 100;

/* ---------- Notes ---------- */

export function packNotes(notes: readonly Note[]): PackedNotes {
  const out = new Uint8Array(notes.length * 10);
  let at = 0;
  const write = (v: number): void => {
    for (; v > 127; v = Math.floor(v / 128)) out[at++] = (v & 127) | 128;
    out[at++] = v;
  };
  let before = 0;
  for (const { t, d, lane } of notes) {
    const time = Math.round(t * TICKS);
    write((time - before) * 4 + lane);
    write(Math.round(d * TICKS));
    before = time;
  }
  return { count: notes.length, bytes: out.slice(0, at) };
}

/** As whole hundredths of a ms. */
interface NoteTable {
  at: Int32Array;
  long: Int32Array;
  lane: Uint8Array;
}

/** Null unless these are the notes of a chart: in order, inside of a song, and never two at once in a lane. */
function readNotes({ count, bytes }: PackedNotes): NoteTable | null {
  if (count < 1 || count > MAX_NOTES) return null;
  const table = { at: new Int32Array(count), long: new Int32Array(count), lane: new Uint8Array(count) };
  const free = [0, 0, 0, 0];
  let next = 0;
  const read = (): number => {
    for (let v = 0, scale = 1; scale < 2 ** 35; scale *= 128) {
      const byte = bytes[next++];
      if (byte === undefined) return NaN;
      v += (byte & 127) * scale;
      if (byte < 128) return v;
    }
    return NaN;
  };
  let time = 0;
  for (let i = 0; i < count; i++) {
    const step = read();
    const lane = step % 4;
    const long = read();
    time += (step - lane) / 4;
    if (!(time + long <= MAX_TIME_MS * TICKS) || time < free[lane] || (i > 0 && time === table.at[i - 1] && lane <= table.lane[i - 1])) return null;
    free[lane] = time + long + 1;
    table.at[i] = time;
    table.long[i] = long;
    table.lane[i] = lane;
  }
  return next === bytes.length ? table : null;
}

/** Two computers hear the same song a little differently. */
const SAME_MS = 15;
const SAME_LENGTH_MS = 100;
const SAME_SHARE = 0.95;

/** Whether two charts are so alike that runs on them can be compared. */
export function sameChart(a: PackedNotes, b: PackedNotes): boolean {
  const needed = SAME_SHARE * Math.max(a.count, b.count);
  if (Math.min(a.count, b.count) < needed) return false;
  const [x, y] = [readNotes(a), readNotes(b)];
  if (!x || !y) return false;
  let same = 0;
  let from = 0;
  for (let i = 0; i < a.count; i++) {
    const at = x.at[i];
    while (from < b.count && y.at[from] < at - SAME_MS * TICKS) from++;
    for (let k = from; k < b.count && y.at[k] <= at + SAME_MS * TICKS; k++) {
      if (y.lane[k] !== x.lane[i] || y.long[k] > 0 !== x.long[i] > 0 || Math.abs(y.long[k] - x.long[i]) > SAME_LENGTH_MS * TICKS) continue;
      same++;
      break;
    }
  }
  return same >= needed;
}

/* ---------- Runs ---------- */

export function packRun({ song, level, notes, replay }: { song: string; level: number; notes: readonly Note[]; replay: Replay }): Uint8Array<ArrayBuffer> {
  const { times, kinds, mode } = replay;
  const packed = packNotes(notes);
  const name = new TextEncoder().encode(song);
  const out = new Uint8Array(HEAD + times.length * 9 + name.length + packed.bytes.length);
  const head = new DataView(out.buffer);
  head.setUint16(0, MAGIC, true);
  head.setUint8(2, FORMAT);
  head.setUint8(3, replay.rules);
  head.setUint8(4, DIFFICULTIES.indexOf(replay.difficulty));
  head.setUint8(5, modBits(mode));
  head.setUint8(6, Math.round(mode.rate * 100));
  head.setUint8(7, name.length);
  head.setUint32(8, mode.seed, true);
  head.setUint16(12, replay.beatmapVersion, true);
  head.setUint16(14, Math.min(level, 0xffff), true);
  head.setUint32(16, times.length, true);
  head.setUint32(20, packed.count, true);
  // First, because it has to start at a multiple of eight.
  new Float64Array(out.buffer, HEAD, times.length).set(times);
  let at = HEAD + times.length * 8;
  for (const part of [kinds, name, packed.bytes]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const modBits = ({ mods }: PlayMode): number => MODS.reduce((bits, id, i) => (mods.includes(id) ? bits | (1 << i) : bits), 0);
export const modsOf = (bits: number): PlayMode['mods'] => MODS.filter((_, i) => bits & (1 << i));

/** Null when it is damaged. `outdated` when it was made by other rules than the present ones. */
export function readRun(bytes: Uint8Array<ArrayBuffer>): SentRun | 'outdated' | null {
  if (bytes.length < HEAD || bytes.length > MAX_RUN_BYTES) return null;
  const head = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (head.getUint16(0, true) !== MAGIC) return null;
  if (head.getUint8(2) !== FORMAT || head.getUint8(3) !== RULES) return 'outdated';
  const difficulty = DIFFICULTIES[head.getUint8(4)];
  const rate = head.getUint8(6) / 100;
  const nameLength = head.getUint8(7);
  const events = head.getUint32(16, true);
  const notesAt = HEAD + events * 9 + nameLength;
  if (!difficulty || rate > 1.5 || events > MAX_EVENTS || notesAt > bytes.length) return null;
  const song = new TextDecoder().decode(bytes.subarray(notesAt - nameLength, notesAt));
  if (!isPublicSong(song)) return null;
  const mode: PlayMode = { mods: modsOf(head.getUint8(5)), rate, seed: head.getUint32(8, true), tune: null };
  return {
    song, difficulty, mode,
    beatmapVersion: head.getUint16(12, true),
    level: Math.max(1, head.getUint16(14, true)),
    notes: { count: head.getUint32(20, true), bytes: bytes.slice(notesAt) },
    times: new Float64Array(bytes.buffer.slice(bytes.byteOffset + HEAD, bytes.byteOffset + HEAD + events * 8)),
    kinds: bytes.slice(HEAD + events * 8, HEAD + events * 9),
  };
}

/** A made-up chart must not be worth more than a hard one that the game would make. */
const MOST_STARS: Record<DifficultyId, number> = { easy: 2, normal: 3.2, hard: 4.5, expert: 6.5 };
/** How far before and after the song keys can be pressed, and how far back the song jumps after a pause. */
const SLACK_MS = 10_000;
/** Nobody hits as evenly as this. */
const LEAST_SPREAD_MS = 1.5;

export interface JudgedRun {
  result: PlayResult;
  stars: number;
  points: number;
}

/** Plays the run again. Null when nobody can have played it like that, or when it does not count. */
export function judgeRun({ difficulty, mode, notes: packed, times, kinds }: SentRun): JudgedRun | null {
  const table = readNotes(packed);
  if (!table || !countsAsBest(mode) || !plausible(table, times, kinds)) return null;
  const notes: Note[] = new Array(packed.count);
  for (let i = 0; i < packed.count; i++) notes[i] = { t: table.at[i] / TICKS, d: table.long[i] / TICKS, lane: table.lane[i] as Lane };
  const chart: Chart = { difficulty, notes, stars: 0, nps: 0 };
  const { result } = judgeReplay(applyMods(chart, mode.mods, mode.seed), { times, kinds, mode });
  if (mode.mods.includes('suddendeath') && result.counts[4] > 0) return null;
  if (result.errors.length >= 30 && spread(result.errors) < LEAST_SPREAD_MS) return null;
  const stars = Math.min(MOST_STARS[difficulty], Math.round(starRating(notes) * 100) / 100);
  return { result, stars, points: pointsFor({ stars, rate: mode.rate, accuracy: result.accuracy }) };
}

function plausible({ at, long }: NoteTable, times: Float64Array, kinds: Uint8Array): boolean {
  const last = at.length - 1;
  const end = (at[last] + long[last]) / TICKS + 2 * SLACK_MS;
  let latest = -SLACK_MS;
  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    // Also false for NaN.
    if (!(t >= latest - SLACK_MS && t <= end) || kinds[i] > PAUSED) return false;
    if (t > latest) latest = t;
  }
  // Two keys per note and a good deal of nerves.
  return times.length <= at.length * 12 + 2000;
}

function spread(errors: readonly number[]): number {
  const mean = errors.reduce((a, b) => a + b, 0) / errors.length;
  return Math.sqrt(errors.reduce((sum, e) => sum + (e - mean) ** 2, 0) / errors.length);
}
