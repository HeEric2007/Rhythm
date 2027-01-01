import { describe, expect, it } from 'vitest';
import demo from '../../src/app/demo-beatmap.json';
import { barLines, busiest, sectionChart } from '../../src/game/practice.ts';
import type { Beatmap, Chart, Lane } from '../../src/types.ts';

const beatmap = demo as unknown as Beatmap;
const chart = (notes: [number, number, number?][]): Chart => ({
  difficulty: 'hard', stars: 1, nps: 1, notes: notes.map(([t, lane, d = 0]) => ({ t, lane: lane as Lane, d })),
});

describe('practice', () => {
  it('offers the bar lines and both ends of the song', () => {
    const beats = Array.from({ length: 40 }, (_, i) => 200 + i * 500);
    const lines = barLines({ ...beatmap, beats, downbeat: 2, durationMs: 21000 });
    expect(lines.slice(0, 4)).toEqual([0, 1200, 3200, 5200]);
    expect(lines.at(-1)).toBe(21000);
    for (let i = 1; i < lines.length; i++) expect(lines[i]).toBeGreaterThan(lines[i - 1]);
  });

  it('works for a song without beats', () => {
    const lines = barLines({ ...beatmap, beats: [], downbeat: 0, durationMs: 9000 });
    expect(lines).toEqual([0, 9000]);
    expect(busiest(chart([[100, 0]]), lines)).toEqual([0, 1]);
  });

  it('suggests the bars with the most notes', () => {
    const lines = Array.from({ length: 21 }, (_, i) => i * 2000);
    const notes: [number, number][] = [];
    for (let t = 0; t < 40000; t += t >= 20000 && t < 34000 ? 250 : 1000) notes.push([t, (t / 250) % 4]);
    const [from, to] = busiest(chart(notes), lines);
    expect(to - from).toBe(8);
    expect(from).toBeGreaterThanOrEqual(9);
    expect(to).toBeLessThanOrEqual(18);
  });

  it('suggests a part that fits the demo song', () => {
    const lines = barLines(beatmap);
    for (const c of Object.values(beatmap.charts)) {
      const [from, to] = busiest(c, lines);
      const length = lines[to] - lines[from];
      expect(length).toBeGreaterThan(5000);
      expect(length).toBeLessThan(18000);
    }
  });

  it('keeps the notes of the part and ends long ones with it', () => {
    const c = chart([[500, 0], [980, 1], [1500, 2, 900], [1990, 3], [2400, 0]]);
    expect(sectionChart(c, { fromMs: 1000, toMs: 2000 }).notes).toEqual([
      { t: 980, lane: 1, d: 0 }, { t: 1500, lane: 2, d: 500 },
    ]);
    expect(sectionChart(c, { fromMs: 2000, toMs: null }).notes.map((n) => n.t)).toEqual([1990, 2400]);
  });
});
