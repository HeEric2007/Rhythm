import type { DifficultyId, Grade, Judgement, PlayResult } from '../types.ts';
import { NoteState } from './chart-data.ts';
import type { ChartData } from './chart-data.ts';

/** Half-widths in ms: perfect, great, good, ok. Later than ok is a miss. */
export const WINDOWS = [38, 68, 105, 140] as const;
export const HIT_WINDOW = WINDOWS[3];
/** A hold may be let go this much before its end. */
export const RELEASE_WINDOW = 135;
/** Accuracy weights in tenths, so that sums stay exact. */
const WEIGHTS = [10, 9, 6, 3, 0] as const;
/**
 * advance() stays this far behind, because an input event can be delivered after
 * a frame that is newer than it. press() and release() settle up to their exact time.
 */
const EVENT_SLACK = 16;
/** After a pause, holds that were running must be caught again within this time. */
const REGRAB_MS = 250;

export const MAX_SCORE = 1_000_000;

export interface JudgeSink {
  /** `error` is signed ms (0 for misses and tails). */
  onJudge(judgement: Judgement, lane: number, error: number, tail: boolean, note: number): void;
  /** `combo` is the length of the combo that was lost (at least 1). */
  onComboBreak(combo: number): void;
}

export function judgementFor(errorMs: number): Judgement {
  const e = Math.abs(errorMs);
  return e <= WINDOWS[0] ? 0 : e <= WINDOWS[1] ? 1 : e <= WINDOWS[2] ? 2 : e <= WINDOWS[3] ? 3 : 4;
}

/** Scores that earn C, B, A, S and SS. */
export const RANKS = [550_000, 700_000, 800_000, 900_000, 980_000] as const;
export const GRADES: readonly Grade[] = ['D', 'C', 'B', 'A', 'S', 'SS'];

export function gradeFor(score: number): Grade {
  let i = 0;
  while (i < RANKS.length && score >= RANKS[i]) i++;
  return GRADES[i];
}

/**
 * The rules of the game. Knows nothing about frames, audio or drawing. Times are those of the song;
 * windows and errors are real time, so at another song speed both are converted.
 */
export class Judge {
  readonly counts = new Int32Array(5);
  score = 0;
  /** Of what has been judged so far; 1 before the first note. */
  accuracy = 1;
  combo = 0;
  maxCombo = 0;
  judged = 0;
  /** Song time per real time. Only to be changed together with reset(). */
  rate: number;
  /** The latest time it has moved on to. */
  settledTo = -Infinity;

  private readonly data: ChartData;
  private readonly sink: JudgeSink;
  /** Per lane: position in laneNotes of the earliest unjudged head. */
  private readonly next = new Int32Array(4);
  /** Per lane: running hold, or -1. */
  private readonly active = new Int32Array(4);
  private readonly detached = new Uint8Array(4);
  private regrabBy = -Infinity;
  private readonly errors: Float32Array;
  private errorCount = 0;
  private weight = 0;

  constructor(data: ChartData, sink: JudgeSink, rate = 1) {
    this.rate = rate;
    this.data = data;
    this.sink = sink;
    this.errors = new Float32Array(data.count);
    this.reset();
  }

  get complete(): boolean {
    return this.judged === this.data.units;
  }

  reset(): void {
    this.data.state.fill(NoteState.Pending);
    this.counts.fill(0);
    this.active.fill(-1);
    this.detached.fill(0);
    for (let l = 0; l < 4; l++) this.next[l] = this.data.laneStart[l];
    this.regrabBy = -Infinity;
    this.settledTo = -Infinity;
    this.errorCount = 0;
    this.weight = 0;
    this.score = 0;
    this.accuracy = 1;
    this.combo = 0;
    this.maxCombo = 0;
    this.judged = 0;
  }

  /** Returns whether the press was used for a note. */
  press(lane: number, t: number): boolean {
    this.settle(t);
    const hold = this.active[lane];
    if (hold >= 0) {
      if (this.detached[lane]) {
        this.detached[lane] = 0;
        return true;
      }
      // Second finger in a lane that is held: only meaningful at the very end.
      if (t < this.data.ends[hold] - RELEASE_WINDOW * this.rate) return false;
      this.endHold(lane, 0);
    }
    const at = this.next[lane];
    if (at >= this.data.laneStart[lane + 1]) return false;
    const note = this.data.laneNotes[at];
    const error = (t - this.data.times[note]) / this.rate;
    if (error < -HIT_WINDOW) return false;
    this.next[lane] = at + 1;
    this.errors[this.errorCount++] = error;
    if (this.data.holds[note]) {
      this.data.state[note] = NoteState.Holding;
      this.active[lane] = note;
      this.detached[lane] = 0;
    } else {
      this.data.state[note] = NoteState.Done;
    }
    this.count(judgementFor(error), lane, error, false, note);
    return true;
  }

  release(lane: number, t: number): void {
    this.settle(t);
    const hold = this.active[lane];
    if (hold < 0 || this.detached[lane]) return;
    if (t < this.regrabBy) this.detached[lane] = 1;
    else this.endHold(lane, t >= this.data.ends[hold] - RELEASE_WINDOW * this.rate ? 0 : 4);
  }

  /** Time has reached `t`: complete holds and turn overdue notes into misses. */
  advance(t: number): void {
    this.settle(t - EVENT_SLACK * this.rate);
  }

  /** The game paused at `t`: running holds wait to be caught again. */
  suspend(t: number): void {
    this.settle(t);
    this.regrabBy = t + REGRAB_MS * this.rate;
    for (let lane = 0; lane < 4; lane++) if (this.active[lane] >= 0) this.detached[lane] = 1;
  }

  result(trackId: string, difficulty: DifficultyId): PlayResult {
    const c = this.counts;
    const accuracy = this.judged ? this.accuracy : 0;
    return {
      trackId,
      difficulty,
      score: this.score,
      accuracy,
      maxCombo: this.maxCombo,
      counts: [c[0], c[1], c[2], c[3], c[4]],
      errors: Array.from(this.errors.subarray(0, this.errorCount), (e) => Math.round(e * 100) / 100),
      fullCombo: this.judged > 0 && c[4] === 0,
      grade: gradeFor(this.score),
      playedAt: Date.now(),
    };
  }

  /**
   * Applies everything that happens by itself up to `t`, in the order it happens
   * across lanes: combo and score must not depend on how often this is called.
   */
  settle(t: number): void {
    if (t > this.settledTo) this.settledTo = t;
    const { laneNotes, laneStart, ends, holds, state } = this.data;
    for (;;) {
      let lane = -1;
      let due = Infinity;
      for (let l = 0; l < 4; l++) {
        const hold = this.active[l];
        let at: number;
        if (hold >= 0) {
          at = ends[hold];
          if (this.detached[l] && this.regrabBy < at - RELEASE_WINDOW * this.rate) at = this.regrabBy;
          if (at > t) continue;
        } else {
          if (this.next[l] >= laneStart[l + 1]) continue;
          at = this.deadline(l);
          if (at >= t) continue;
        }
        if (at < due) {
          due = at;
          lane = l;
        }
      }
      if (lane < 0) return;
      const hold = this.active[lane];
      if (hold >= 0) {
        this.endHold(lane, due < ends[hold] ? 4 : 0);
        continue;
      }
      const note = laneNotes[this.next[lane]++];
      state[note] = NoteState.Missed;
      this.count(4, lane, 0, false, note);
      if (holds[note]) this.count(4, lane, 0, true, note);
    }
  }

  /**
   * The latest time at which the lane's next note can be hit. When another note follows
   * closely, a press that is perfect for that one is not spent on the one that was skipped.
   */
  private deadline(lane: number): number {
    const { laneNotes, laneStart, times } = this.data;
    const at = this.next[lane];
    const time = times[laneNotes[at]];
    if (at + 1 >= laneStart[lane + 1]) return time + HIT_WINDOW * this.rate;
    const gap = (times[laneNotes[at + 1]] - time) / this.rate;
    return time + Math.min(HIT_WINDOW, Math.max(WINDOWS[1], gap - WINDOWS[0])) * this.rate;
  }

  private endHold(lane: number, judgement: Judgement): void {
    const note = this.active[lane];
    this.active[lane] = -1;
    this.detached[lane] = 0;
    this.data.state[note] = judgement === 4 ? NoteState.Dropped : NoteState.Done;
    this.count(judgement, lane, 0, true, note);
  }

  private count(judgement: Judgement, lane: number, error: number, tail: boolean, note: number): void {
    this.counts[judgement]++;
    this.judged++;
    this.weight += WEIGHTS[judgement];
    const lost = this.combo;
    this.combo = judgement === 4 ? 0 : this.combo + 1;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;
    const { units } = this.data;
    this.accuracy = this.weight / (10 * this.judged);
    this.score = Math.round((850_000 * this.weight) / (10 * units) + (150_000 * this.maxCombo) / units);
    this.sink.onJudge(judgement, lane, error, tail, note);
    if (judgement === 4 && lost > 0) this.sink.onComboBreak(lost);
  }
}
