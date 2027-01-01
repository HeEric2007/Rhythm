import { ChartData } from '../../src/game/chart-data.ts';
import { chartHash } from '../../src/game/identity.ts';
import { Judge } from '../../src/game/judge.ts';
import { PLAIN } from '../../src/game/mode.ts';
import { applyMods } from '../../src/game/mods.ts';
import { Recorder, type Replay } from '../../src/game/replay.ts';
import type { Chart, Lane, Note, PlayMode, PlayResult } from '../../src/types.ts';

/** The same numbers for the same seed. */
export function random(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Sixteenths with some chords and long notes. */
export function makeChart(seed: number, count: number, gap = 110): Chart {
  const rnd = random(seed);
  const free = [0, 0, 0, 0];
  const notes: Note[] = [];
  for (let t = 1000; notes.length < count; t = Math.round((t + gap) * 100) / 100) {
    const first = Math.floor(rnd() * 4);
    for (const lane of [first, (first + 2) % 4].slice(0, rnd() < 0.2 ? 2 : 1).sort()) {
      if (free[lane] > t || notes.length >= count) continue;
      const d = rnd() < 0.15 ? 3 * gap : 0;
      notes.push({ t, d, lane: lane as Lane });
      free[lane] = t + d + 60;
    }
  }
  return { difficulty: 'hard', notes, stars: 3, nps: 8 };
}

/** Someone who plays this chart, off by up to `wild` ms. */
export function play(made: Chart, { seed = 1, wild = 30, skip = 0, mode = PLAIN as PlayMode, version = 3 } = {}): { replay: Replay; result: PlayResult } {
  const rnd = random(seed);
  const chart = applyMods(made, mode.mods, mode.seed);
  const data = new ChartData(chart);
  const judge = new Judge(data, { onJudge() {}, onComboBreak() {} }, mode.rate);
  const recorder = new Recorder(judge, data.units);
  const keys: { at: number; lane: number; down: boolean }[] = [];
  for (const { t, d, lane } of chart.notes) {
    if (rnd() < skip) continue;
    const at = t + (rnd() * 2 - 1) * wild * mode.rate;
    keys.push({ at, lane, down: true }, { at: Math.max(at + 20, t + d + (rnd() * 20 - 10)), lane, down: false });
  }
  for (const { at, lane, down } of keys.sort((a, b) => a.at - b.at)) {
    if (down) {
      recorder.press(lane, at);
      judge.press(lane, at);
    } else {
      recorder.release(lane, at);
      judge.release(lane, at);
    }
  }
  judge.advance(Infinity);
  const result = judge.result('demo', chart.difficulty);
  return { result, replay: { ...recorder.finish(chart, result, { beatmapVersion: version, mode, audioOffsetMs: 0, visualOffsetMs: 0 })!, hash: chartHash(chart.notes) } };
}
