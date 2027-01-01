import type { Chart, DifficultyId, Judgement, PlayMode, PlayResult } from '../types.ts';
import { ChartData } from './chart-data.ts';
import { chartHash } from './identity.ts';
import { Judge } from './judge.ts';
import { PLAIN, sanitizeMode } from './mode.ts';

/** Bump when the judge judges differently: older replays would show another score than they had. */
export const RULES = 1;
const MAX_EVENTS = 200_000;

/** An event is a lane (0 to 3), plus PRESS when the key went down; or one of the two below. */
const PRESS = 4;
/** The judge had already moved on to this time when a late event came in. */
const SETTLED = 8;
export const PAUSED = 9;

/** Everything that decided the score of a run, in the order in which the judge was told. */
export interface Replay {
  rules: number;
  difficulty: DifficultyId;
  beatmapVersion: number;
  /** Of the notes that were played, after all changes. */
  hash: number;
  mode: PlayMode;
  /** Settings of the run, ms. The times below have the sound delay taken out. */
  audioOffsetMs: number;
  visualOffsetMs: number;
  playedAt: number;
  score: number;
  maxCombo: number;
  /** Song time, ms, exactly as it was judged. */
  times: Float64Array<ArrayBuffer>;
  kinds: Uint8Array<ArrayBuffer>;
}

/** Writes down what the judge is told. Call right before the same call to the judge. */
export class Recorder {
  private times: Float64Array<ArrayBuffer>;
  private kinds: Uint8Array<ArrayBuffer>;
  private count = 0;
  /** How far the written events alone take the judge. */
  private known = -Infinity;
  private readonly judge: Judge;

  constructor(judge: Judge, units: number) {
    this.judge = judge;
    // Enough for a press and a release per judgement and a good deal of nerves.
    this.times = new Float64Array(units * 3 + 1000);
    this.kinds = new Uint8Array(units * 3 + 1000);
  }

  reset(): void {
    this.count = 0;
    this.known = -Infinity;
  }

  press(lane: number, t: number): void {
    this.add(PRESS + lane, t);
  }

  release(lane: number, t: number): void {
    this.add(lane, t);
  }

  suspend(t: number): void {
    this.add(PAUSED, t);
  }

  /** Null when there was far too much to write down. */
  finish(chart: Chart, result: PlayResult, about: Pick<Replay, 'beatmapVersion' | 'mode' | 'audioOffsetMs' | 'visualOffsetMs'>): Replay | null {
    if (this.count >= MAX_EVENTS) return null;
    return {
      ...about,
      rules: RULES,
      difficulty: chart.difficulty,
      hash: chartHash(chart.notes),
      playedAt: result.playedAt,
      score: result.score,
      maxCombo: result.maxCombo,
      times: this.times.slice(0, this.count),
      kinds: this.kinds.slice(0, this.count),
    };
  }

  private add(kind: number, t: number): void {
    const { settledTo } = this.judge;
    if (settledTo > t && settledTo > this.known) this.write(SETTLED, settledTo);
    this.write(kind, t);
  }

  private write(kind: number, t: number): void {
    if (this.count >= MAX_EVENTS) return;
    if (this.count === this.times.length) {
      const times = new Float64Array(this.count * 2);
      const kinds = new Uint8Array(this.count * 2);
      times.set(this.times);
      kinds.set(this.kinds);
      this.times = times;
      this.kinds = kinds;
    }
    this.times[this.count] = t;
    this.kinds[this.count++] = kind;
    if (t > this.known) this.known = t;
  }
}

/**
 * Tells the judge the same again. Events are told in their old order as soon as the song has reached
 * them, and the judge never gets ahead of them, so the result does not depend on the frames.
 */
export class ReplayPlayer {
  /** What the keys look like, for the receptors. */
  readonly down = new Uint8Array(4);
  private readonly replay: Pick<Replay, 'times' | 'kinds'>;
  private readonly judge: Judge;
  private next = 0;

  constructor(replay: Pick<Replay, 'times' | 'kinds'>, judge: Judge) {
    this.replay = replay;
    this.judge = judge;
  }

  reset(): void {
    this.next = 0;
    this.down.fill(0);
  }

  step(t: number): void {
    const { times, kinds } = this.replay;
    while (this.next < times.length && times[this.next] <= t) {
      const at = times[this.next];
      const kind = kinds[this.next++];
      if (kind === SETTLED) this.judge.settle(at);
      else if (kind === PAUSED) {
        this.judge.suspend(at);
        this.down.fill(0);
      } else if (kind >= PRESS) {
        this.down[kind - PRESS] = 1;
        this.judge.press(kind - PRESS, at);
      } else {
        this.down[kind] = 0;
        this.judge.release(kind, at);
      }
    }
  }
}

/** The hits of a replay, known in advance so that their sounds can be exactly on time. */
export interface Hits {
  times: ArrayLike<number>;
  lanes: ArrayLike<number>;
  kinds: ArrayLike<number>;
}

/** Judges a whole replay at once. */
export function judgeReplay(chart: Chart, replay: Pick<Replay, 'times' | 'kinds' | 'mode'>): { result: PlayResult; hits: Hits } {
  const data = new ChartData(chart);
  const times: number[] = [];
  const lanes: number[] = [];
  const kinds: number[] = [];
  const { rate } = replay.mode;
  const judge = new Judge(data, {
    onJudge(judgement: Judgement, lane, error, tail, note) {
      if (tail || judgement === 4) return;
      times.push(data.times[note] + error * rate);
      lanes.push(lane);
      kinds.push(judgement);
    },
    onComboBreak() {},
  }, rate);
  new ReplayPlayer(replay, judge).step(Infinity);
  judge.advance(Infinity);
  return { result: judge.result('', chart.difficulty), hits: { times, lanes, kinds } };
}

/** A replay from storage, or null when it is damaged or does not belong to these notes (any more). */
export function checkReplay(raw: unknown, beatmapVersion: number, chartOf: (mode: PlayMode) => Chart): Replay | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<Replay>;
  const { times, kinds } = r;
  if (r.rules !== RULES || r.beatmapVersion !== beatmapVersion) return null;
  if (!(times instanceof Float64Array) || !(kinds instanceof Uint8Array)) return null;
  if (times.length !== kinds.length || times.length > MAX_EVENTS || !times.every(Number.isFinite) || !kinds.every((k) => k <= PAUSED)) return null;
  const mode = r.mode ? sanitizeMode(r.mode) : { ...PLAIN };
  const chart = chartOf(mode);
  if (r.difficulty !== chart.difficulty || r.hash !== chartHash(chart.notes)) return null;
  const replay: Replay = {
    rules: RULES, difficulty: chart.difficulty, beatmapVersion, hash: r.hash, mode, times, kinds,
    audioOffsetMs: Number(r.audioOffsetMs) || 0, visualOffsetMs: Number(r.visualOffsetMs) || 0,
    playedAt: Number(r.playedAt) || 0, score: Number(r.score), maxCombo: Number(r.maxCombo),
  };
  // The last word: it has to end with the score it had.
  const { result } = judgeReplay(chart, replay);
  return result.score === replay.score && result.maxCombo === replay.maxCombo ? replay : null;
}
