import { beforeAll, describe, expect, test } from 'vitest';
import demo from '../../src/app/demo-beatmap.json';
import { analyse } from '../../src/analysis/index.ts';
import { HOLDS } from '../../src/analysis/holds.ts';
import { JACK_MS } from '../../src/analysis/lanes.ts';
import { RHYTHM } from '../../src/analysis/rhythm.ts';
import { tuneChart } from '../../src/analysis/tune.ts';
import { chartFor, PLAIN } from '../../src/game/mode.ts';
import { makeChartFile, readChartFile } from '../../src/store/chart-file.ts';
import { DIFFICULTIES, type Beatmap, type Chart, type ChartTune, type Note } from '../../src/types.ts';
import { SR, track } from './synth.ts';

const songs: Record<string, Beatmap> = {};
beforeAll(() => {
  songs.demo = demo as unknown as Beatmap;
  songs.sixteenths = analyse(track({ bpm: 128, offset: 0.4, seconds: 50, sixteenths: true, melody: true }), SR);
  songs.fast = analyse(track({ bpm: 175, offset: 0.2, seconds: 40, melody: true }), SR);
  songs.triplets = analyse(track({ bpm: 110, offset: 0.7, seconds: 40, triplets: true }), SR);
  songs.sparse = analyse(track({ bpm: 82, offset: 1.3, seconds: 40 }), SR);
  songs.drifting = analyse(track({ bpm: 0, offset: 0, seconds: 40, beatTime: (b) => 0.5 + b * 0.5 + 0.0008 * b * b }), SR);
  songs.short = analyse(track({ bpm: 120, offset: 0.2, seconds: 3 }), SR);
});

const NONE: ChartTune = { notes: 0, holds: 0, chords: 0 };
const STEPS = [-2, -1, 0, 1, 2];
const everyTune = STEPS.flatMap((notes) => STEPS.flatMap((holds) => STEPS.map((chords) => ({ notes, holds, chords }))));

function rowsOf(notes: Note[]): Note[][] {
  const rows = new Map<number, Note[]>();
  for (const n of notes) rows.set(n.t, [...(rows.get(n.t) ?? []), n]);
  return [...rows.values()];
}
const extras = (c: Chart) => c.notes.length - rowsOf(c.notes).length;
const held = (c: Chart) => c.notes.filter((n) => n.d > 0).length;

/** Quick repeats on a lane, and how many of them are quicker than the generator allows. */
function jacks({ notes, difficulty }: Chart): { quick: number; bad: number } {
  const rows = rowsOf(notes);
  const last = [-1e9, -1e9, -1e9, -1e9];
  let quick = 0, bad = 0;
  rows.forEach((row, i) => {
    for (const n of row) {
      if (n.t - last[n.lane] < JACK_MS[difficulty] - 1) bad++;
      if (i && n.t - rows[i - 1][0].t < 250 && rows[i - 1].some((m) => m.lane === n.lane)) quick++;
      last[n.lane] = n.t;
    }
  });
  return { quick, bad };
}

function checkRules(map: Beatmap, chart: Chart, tune: ChartTune): void {
  const { difficulty: d, notes } = chart;
  const made = map.charts[d];
  const where = JSON.stringify({ d, ...tune });
  const free = [-1e9, -1e9, -1e9, -1e9];
  let fine = notes.length > 0;
  notes.forEach((n, i) => {
    const p = notes[i - 1];
    if (!Number.isFinite(n.t + n.d) || n.t < 0 || n.t + n.d > map.durationMs + 1) fine = false;
    if (p && !(n.t > p.t || (n.t === p.t && n.lane > p.lane))) fine = false;
    if (n.t < free[n.lane] || (n.d > 0 && n.d < 200)) fine = false;
    free[n.lane] = n.t + (n.d > 0 ? n.d + 79.9 : 1);
  });
  expect(fine, `order, overlap and holds ${where}`).toBe(true);

  const rows = rowsOf(notes);
  const next = DIFFICULTIES[Math.min(3, DIFFICULTIES.indexOf(d) + (tune.notes > 0 ? 1 : 0))];
  let gap = Infinity;
  for (let i = 1; i < rows.length; i++) gap = Math.min(gap, rows[i][0].t - rows[i - 1][0].t);
  expect(gap, `gap ${where}`).toBeGreaterThanOrEqual(RHYTHM[next].minGap - 1);
  expect(Math.max(...rows.map((r) => r.length)), `chords ${where}`).toBeLessThanOrEqual(d === 'easy' || d === 'normal' ? 2 : 3);

  const before = jacks(made), after = jacks(chart);
  expect(after.bad, `jacks ${where}`).toBeLessThanOrEqual(before.bad);
  expect(after.quick / rows.length, `repeats ${where}`).toBeLessThanOrEqual(before.quick / rowsOf(made.notes).length + 0.08);

  rows.forEach((row, i) => {
    const hold = row.find((n) => n.d > 0);
    if (!hold) return;
    const inside = rows.slice(i + 1, i + 8).filter((r) => r[0].t < hold.t + hold.d - 1).length;
    if (inside > HOLDS[d].inside) expect.unreachable(`${inside} rows inside a hold ${where}`);
  });
  expect(chart.stars).toBeGreaterThan(0);
  expect(Number.isFinite(chart.nps)).toBe(true);
}

describe('changing a chart', () => {
  test('follows the rules of the generator at every step', () => {
    for (const map of Object.values(songs)) {
      for (const d of DIFFICULTIES) for (const tune of everyTune) checkRules(map, tuneChart(map, d, tune), tune);
    }
  });

  test('only ever plays moments that are in the music', () => {
    for (const map of Object.values(songs)) {
      const heard = new Set([...map.charts.expert.notes.map((n) => n.t), ...map.beats.map((t) => Math.round(t * 100) / 100)]);
      for (const d of DIFFICULTIES) {
        for (const notes of STEPS) expect(tuneChart(map, d, { ...NONE, notes }).notes.every((n) => heard.has(n.t))).toBe(true);
      }
    }
  });

  test('every step does what it says', () => {
    for (const [name, map] of Object.entries(songs)) {
      if (name === 'short') continue;
      for (const d of DIFFICULTIES) {
        const series = (key: keyof ChartTune, of: (c: Chart) => number) => STEPS.map((s) => of(tuneChart(map, d, { ...NONE, [key]: s })));
        const grows = (v: number[], what: string) => {
          expect(v[0] < v[2] && v[0] <= v[1] && v[1] <= v[2] && v[2] < v[3] && v[3] <= v[4], `${name} ${d} ${what} ${v}`).toBe(true);
        };
        grows(series('notes', (c) => c.notes.length), 'notes');
        grows(series('chords', extras), 'chords');
        const holds = series('holds', held);
        expect(holds[0]).toBe(0);
        expect(holds[1] <= holds[2] && holds[2] < holds[3] && holds[3] <= holds[4], `${name} ${d} holds ${holds}`).toBe(true);
        expect(extras(tuneChart(map, d, { ...NONE, chords: -2 }))).toBe(0);
      }
    }
  });

  test('leaves out what the music leans on least', () => {
    const map = songs.sixteenths;
    const beat = 60_000 / 128;
    const onBeat = (c: Chart) => {
      const rows = rowsOf(c.notes);
      return rows.filter(([n]) => Math.abs((n.t - 400) / beat - Math.round((n.t - 400) / beat)) < 0.05).length;
    };
    for (const d of ['normal', 'hard', 'expert'] as const) {
      const made = map.charts[d], less = tuneChart(map, d, { ...NONE, notes: -2 });
      expect(rowsOf(less.notes).length).toBeLessThan(0.6 * rowsOf(made.notes).length);
      expect(onBeat(less)).toBeGreaterThan(0.95 * onBeat(made));
    }
  });

  test('keeps quiet parts from running empty', () => {
    const count = (c: Chart, a: number, b: number) => rowsOf(c.notes).filter(([n]) => n.t >= a && n.t < b).length;
    const made = songs.demo.charts.hard, less = tuneChart(songs.demo, 'hard', { ...NONE, notes: -2 });
    for (let t = 0; t < 60_000; t += 7500) {
      const all = count(made, t, t + 7500);
      if (all > 8) expect(count(less, t, t + 7500) / all).toBeGreaterThan(0.25);
    }
  });

  test('does not touch lanes that it has no reason to', () => {
    for (const d of DIFFICULTIES) {
      const made = songs.demo.charts[d];
      const taps = tuneChart(songs.demo, d, { ...NONE, holds: -2 });
      const moved = taps.notes.filter((n, i) => n.t !== made.notes[i].t || n.lane !== made.notes[i].lane).length;
      expect(moved).toBe(0);
    }
  });

  test('is the chart as made without a change, and the same every time with one', () => {
    for (const d of DIFFICULTIES) {
      expect(tuneChart(songs.demo, d, NONE)).toBe(songs.demo.charts[d]);
      const copy = structuredClone(songs.demo);
      const tune = { notes: 2, holds: 1, chords: 1 };
      expect(tuneChart(songs.demo, d, tune)).toEqual(tuneChart(copy, d, tune));
      expect(songs.demo).toEqual(copy);
      expect(chartFor(songs.demo, d, { ...PLAIN, tune })).toEqual(tuneChart(copy, d, tune));
    }
  });

  test('is quick enough to follow a slider', () => {
    const long = structuredClone(songs.demo);
    // Ten minutes of the same song.
    for (const d of DIFFICULTIES) long.charts[d].notes = Array.from({ length: 9 }, (_, k) => songs.demo.charts[d].notes.map((n) => ({ ...n, t: Math.round((n.t + k * 70_312.5) * 100) / 100 }))).flat();
    long.beats = Array.from({ length: 1350 }, (_, i) => i * 468.75);
    long.durationMs = 640_000;
    const start = performance.now();
    for (const d of DIFFICULTIES) tuneChart(long, d, { notes: 2, holds: 2, chords: 2 });
    expect((performance.now() - start) / 4).toBeLessThan(50);
  });
});

test('every chart passes the checks for charts from other people', async () => {
  for (const [name, beatmap] of Object.entries(songs)) {
    const meta = { id: 'file:0123456789abcdef', title: name, artist: '', durationMs: beatmap.durationMs, art: null };
    const back = await readChartFile(await makeChartFile({ meta, beatmap, tune: null }));
    expect(back.beatmap.charts, name).toEqual(beatmap.charts);
  }
});
