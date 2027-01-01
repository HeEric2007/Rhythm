import { describe, expect, it } from 'vitest';
import { ChartData } from '../../src/game/chart-data.ts';
import { chartHash } from '../../src/game/identity.ts';
import { Judge } from '../../src/game/judge.ts';
import { PLAIN } from '../../src/game/mode.ts';
import { checkReplay, judgeReplay, Recorder, ReplayPlayer } from '../../src/game/replay.ts';
import type { Replay } from '../../src/game/replay.ts';
import { loadReplay, saveReplay } from '../../src/store/replays.ts';
import { putFile } from '../../src/store/files.ts';
import type { Beatmap, Chart, Note, PlayMode, PlayResult } from '../../src/types.ts';

type Random = () => number;

function random(seed: number): Random {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Dense enough for jacks, chords and long notes that end close to the next note. */
function randomChart(rnd: Random): Chart {
  const free = [0, 0, 0, 0];
  const notes: Note[] = [];
  for (let t = 500; t < 30_000; t += 40 + rnd() * 260) {
    for (let lane = 0; lane < 4; lane++) {
      if (rnd() > 0.4 || free[lane] > t) continue;
      const d = rnd() < 0.3 ? 120 + rnd() * 900 : 0;
      notes.push({ t, d, lane: lane as Note['lane'] });
      free[lane] = t + d + 50 + rnd() * 100;
    }
  }
  return { difficulty: 'hard', stars: 1, nps: 1, notes };
}

const sink = { onJudge() {}, onComboBreak() {} };
const about = (mode: PlayMode) => ({ beatmapVersion: 3, mode, audioOffsetMs: 12, visualOffsetMs: 0 });
/** All but the time of day. */
const plain = ({ playedAt: _, ...rest }: PlayResult) => rest;

interface Key {
  at: number;
  seen: number;
  lane: number;
  down: boolean;
}

/** Someone who mostly hits, often badly, lets go at any time and presses keys for nothing. */
function keysFor(chart: Chart, rate: number, rnd: Random): Key[] {
  const keys: Key[] = [];
  const tap = (lane: number, from: number, to: number): void => {
    for (const [at, down] of [[from, true], [to, false]] as const) {
      // Usually delivered before the next frame, now and then long after it.
      keys.push({ at, seen: at + (rnd() < 0.1 ? rnd() * 90 : rnd() * 6), lane, down });
    }
  };
  for (const { t, d, lane } of chart.notes) {
    if (rnd() < 0.12) continue;
    const from = t + (rnd() + rnd() - 1) * 150 * rate;
    tap(lane, from, from + 30 + (rnd() < 0.7 ? d : rnd() * d));
  }
  for (let i = 0; i < 60; i++) tap(Math.floor(rnd() * 4), rnd() * 30_000, rnd() * 30_000);
  return keys.sort((a, b) => a.seen - b.seen);
}

/** Like the session does it: frames of any length, keys in between, and pauses that go back a little. */
function play(chart: Chart, mode: PlayMode, rnd: Random, pauses: number): { replay: Replay; result: PlayResult } {
  const data = new ChartData(chart);
  const judge = new Judge(data, sink, mode.rate);
  const recorder = new Recorder(judge, data.units);
  // A run that was given up must leave nothing behind.
  recorder.press(0, 400);
  judge.press(0, 400);
  judge.reset();
  recorder.reset();

  const keys = keysFor(chart, mode.rate, rnd);
  let next = 0;
  let frontier = 0;
  for (let t = 0; t < 33_000; t += 1 + rnd() * (rnd() < 0.03 ? 300 : 20)) {
    for (; next < keys.length && keys[next].seen <= t; next++) {
      const { at, lane, down } = keys[next];
      if (down) {
        recorder.press(lane, at);
        judge.press(lane, at);
      } else {
        recorder.release(lane, at);
        judge.release(lane, at);
      }
    }
    judge.advance(t);
    frontier = Math.max(frontier, t);
    if (pauses > 0 && rnd() < 0.01) {
      pauses--;
      recorder.suspend(frontier);
      judge.suspend(frontier);
      t = frontier - 1500 * mode.rate;
      for (let lane = 0; lane < 4; lane++) {
        if (rnd() < 0.3) continue;
        const at = frontier - 100 + rnd() * 400;
        keys.push({ at, seen: at + 2, lane, down: true });
      }
      const rest = keys.splice(next).sort((a, b) => a.seen - b.seen);
      keys.push(...rest);
    }
  }
  judge.advance(Infinity);
  const result = judge.result('x', chart.difficulty);
  return { replay: recorder.finish(chart, result, about(mode))!, result };
}

/** Watches it at some frame rate. */
function watch(chart: Chart, replay: Replay, frame: () => number): PlayResult {
  const judge = new Judge(new ChartData(chart), sink, replay.mode.rate);
  const player = new ReplayPlayer(replay, judge);
  for (let t = -1000; t < 33_000; t += frame()) {
    player.step(t);
    judge.advance(t);
  }
  player.step(Infinity);
  judge.advance(Infinity);
  return judge.result('x', chart.difficulty);
}

describe('replays', () => {
  it('end with exactly the same result, whatever the frames, speed and pauses', () => {
    let hits = 0;
    let misses = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const rnd = random(seed);
      const chart = randomChart(rnd);
      const mode: PlayMode = { ...PLAIN, rate: [1, 0.5, 0.85, 1.5][seed % 4] };
      const { replay, result } = play(chart, mode, rnd, seed % 3 === 0 ? 0 : 6);
      hits += result.errors.length;
      misses += result.counts[4];
      for (const frame of [() => 1, () => 1000 / 60, () => 1000 / 144, () => 1 + rnd() * 400]) {
        expect(plain(watch(chart, replay, frame))).toEqual(plain(result));
      }
      expect(judgeReplay(chart, replay).result.score).toBe(result.score);
    }
    // Otherwise this proves nothing.
    expect(hits).toBeGreaterThan(3000);
    expect(misses).toBeGreaterThan(2000);
  });

  it('knows when each hit sounds', () => {
    const chart = randomChart(random(5));
    const { replay, result } = play(chart, PLAIN, random(6), 0);
    const { hits } = judgeReplay(chart, replay);
    expect(hits.times.length).toBe(result.errors.length);
    const pressed = new Set(replay.times);
    expect(Array.from(hits.times).every((t) => pressed.has(t) || replay.times.some((p) => Math.abs(p - t) < 1e-6))).toBe(true);
  });

  it('are written down in full, however many keys are pressed', () => {
    const chart: Chart = { difficulty: 'easy', stars: 1, nps: 1, notes: [{ t: 90_000, d: 0, lane: 1 }] };
    const judge = new Judge(new ChartData(chart), sink);
    const recorder = new Recorder(judge, 1);
    for (let i = 0; i < 5000; i++) recorder.press(2, i);
    recorder.press(1, 90_010);
    judge.press(1, 90_010);
    const replay = recorder.finish(chart, judge.result('x', 'easy'), about(PLAIN))!;
    expect(replay.times.length).toBe(5001);
    expect(judgeReplay(chart, replay).result.errors).toEqual([10]);
    for (let i = 0; i < 300_000; i++) recorder.press(2, i);
    expect(recorder.finish(chart, judge.result('x', 'easy'), about(PLAIN))).toBeNull();
  });
});

describe('checkReplay', () => {
  const rnd = random(9);
  const chart = randomChart(rnd);
  const { replay } = play(chart, { ...PLAIN, mods: ['hidden'], rate: 1.25 }, rnd, 2);
  const check = (raw: unknown, version = 3, notes = chart): Replay | null => checkReplay(raw, version, () => notes);

  it('accepts what was saved', () => {
    expect(check(structuredClone(replay))).toEqual(replay);
  });

  it('refuses a replay of other notes, and damaged ones', () => {
    const moved = { ...chart, notes: chart.notes.map((n, i) => (i === 7 ? { ...n, t: n.t + 1 } : n)) };
    expect(check(replay, 3, moved)).toBeNull();
    expect(check(replay, 4)).toBeNull();
    for (const patch of [
      { rules: 0 }, { hash: 1 }, { score: replay.score + 1 }, { difficulty: 'easy' }, { times: [1, 2] }, { kinds: new Uint8Array(3) },
      { times: replay.times.map(() => NaN) }, { kinds: replay.kinds.map(() => 77) }, { mode: PLAIN }, { times: new Float64Array(300_000), kinds: new Uint8Array(300_000) },
    ]) expect(check({ ...replay, ...patch }), Object.keys(patch).join()).toBeNull();
    for (const raw of [null, 'x', 4, [], {}]) expect(check(raw)).toBeNull();
  });
});

describe('the stored replays', () => {
  const rnd = random(21);
  const chart = randomChart(rnd);
  const beatmap = { version: 3, charts: { hard: chart } } as unknown as Beatmap;
  const first = play(chart, PLAIN, rnd, 1).replay;
  const second = play(chart, PLAIN, rnd, 1).replay;

  it('are the last and the best one', async () => {
    void saveReplay('a', first, true);
    void saveReplay('a', second, false);
    expect((await loadReplay('a', 'hard', 'best', beatmap))?.score).toBe(first.score);
    expect((await loadReplay('a', 'hard', 'last', beatmap))?.score).toBe(second.score);
    expect(await loadReplay('b', 'hard', 'last', beatmap)).toBeNull();
  });

  it('are thrown away when the chart has changed', async () => {
    expect(chartHash(chart.notes)).toBe(first.hash);
    await putFile('replays:a|hard|last', { ...second, hash: 5 });
    expect(await loadReplay('a', 'hard', 'last', beatmap)).toBeNull();
    expect(await loadReplay('a', 'hard', 'last', beatmap)).toBeNull();
    expect(await loadReplay('a', 'hard', 'best', beatmap)).not.toBeNull();
  });
});
