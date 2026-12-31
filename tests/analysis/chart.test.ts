import { beforeAll, describe, expect, test } from 'vitest';
import { analyse, BEATMAP_VERSION } from '../../src/analysis/index.ts';
import { renderDemo } from '../../src/audio/demo.ts';
import { DIFFICULTIES, type Beatmap, type Note } from '../../src/types.ts';
import { SR, click, noise, track } from './synth.ts';
import { createRng } from '../../src/analysis/util.ts';

const MIN_GAP = { easy: 300, normal: 165, hard: 88, expert: 62 };

function rowsOf(notes: Note[]): Note[][] {
  const rows: Note[][] = [];
  for (const n of notes) {
    const last = rows[rows.length - 1];
    if (last && last[0].t === n.t) last.push(n);
    else rows.push([n]);
  }
  return rows;
}

function checkInvariants(map: Beatmap): void {
  const count = DIFFICULTIES.map((d) => map.charts[d].notes.length);
  const stars = DIFFICULTIES.map((d) => map.charts[d].stars);
  for (let i = 1; i < 4; i++) {
    expect(count[i]).toBeGreaterThanOrEqual(count[i - 1]);
    expect(stars[i]).toBeGreaterThan(stars[i - 1]);
  }

  for (const d of DIFFICULTIES) {
    const { notes, difficulty } = map.charts[d];
    expect(difficulty).toBe(d);
    const free = [-1e9, -1e9, -1e9, -1e9];
    notes.forEach((n, i) => {
      expect(Number.isFinite(n.t) && Number.isFinite(n.d)).toBe(true);
      expect(n.t).toBeGreaterThanOrEqual(0);
      expect(n.t + n.d).toBeLessThanOrEqual(map.durationMs + 1);
      if (i > 0) expect(n.t > notes[i - 1].t || (n.t === notes[i - 1].t && n.lane > notes[i - 1].lane)).toBe(true);
      expect(n.t).toBeGreaterThanOrEqual(free[n.lane]);
      free[n.lane] = n.t + (n.d > 0 ? n.d + 79.9 : 1);
    });

    const rows = rowsOf(notes);
    for (let i = 1; i < rows.length; i++) expect(rows[i][0].t - rows[i - 1][0].t).toBeGreaterThanOrEqual(MIN_GAP[d] - 1);
    const most = Math.max(...rows.map((r) => r.length));
    expect(most).toBeLessThanOrEqual(d === 'easy' || d === 'normal' ? 2 : 3);

    const holds = notes.filter((n) => n.d > 0);
    expect(holds.length).toBeLessThanOrEqual(0.2 * notes.length);
    for (const h of holds) expect(h.d).toBeGreaterThan(200);
    if (d === 'easy' || d === 'normal') {
      for (const h of holds) expect(notes.filter((n) => n.t > h.t + 1 && n.t < h.t + h.d - 1)).toHaveLength(0);
    }
    // Rows an easier chart plays are part of every harder one.
    const harder = map.charts[DIFFICULTIES[Math.min(3, DIFFICULTIES.indexOf(d) + 1)]];
    const times = new Set(harder.notes.map((n) => n.t));
    expect(notes.every((n) => times.has(n.t))).toBe(true);
    if (notes.length >= 60) {
      for (let lane = 0; lane < 4; lane++) {
        const share = notes.filter((n) => n.lane === lane).length / notes.length;
        expect(share).toBeGreaterThan(0.18);
        expect(share).toBeLessThan(0.32);
      }
    }
  }
}

describe('synthetic tracks', () => {
  test.each([
    ['128 BPM with sixteenths', { bpm: 128, offset: 0.4, seconds: 60, sixteenths: true, melody: true, noise: 0.003 }],
    ['175 BPM', { bpm: 175, offset: 0.2, seconds: 60, melody: true }],
    ['triplets', { bpm: 110, offset: 0.7, seconds: 60, triplets: true }],
    ['slow and sparse', { bpm: 82, offset: 1.3, seconds: 40 }],
  ])('%s', (_name, options) => {
    checkInvariants(analyse(track(options), SR));
  });

  test('notes sit on the played sixteenths', () => {
    const map = analyse(track({ bpm: 120, offset: 0.5, seconds: 40, sixteenths: true }), SR);
    for (const n of map.charts.expert.notes) {
      const tick = (n.t - 500) / 125;
      expect(Math.abs(tick - Math.round(tick)) * 125).toBeLessThan(8);
    }
  });

  test('triplets are charted as triplets', () => {
    const map = analyse(track({ bpm: 120, offset: 0.5, seconds: 40, triplets: true }), SR);
    const notes = rowsOf(map.charts.expert.notes).map((r) => r[0]);
    const third = notes.filter((n) => {
      const u = ((n.t - 500) / 500) % 1;
      return Math.abs(u - 1 / 3) < 0.03 || Math.abs(u - 2 / 3) < 0.03;
    });
    expect(third.length).toBeGreaterThan(notes.length * 0.4);
  });

  test('swung sixteenths keep their played timing', () => {
    const x = new Float32Array(SR * 60);
    const rng = createRng(4);
    for (let b = 0; b < 88; b++) {
      const t = 0.5 + (b * 60) / 90;
      click(x, t, b % 2 ? 0.5 : 0.8);
      for (const u of [0, 1 / 3, 0.5, 5 / 6]) noise(x, t + (u * 60) / 90, 0.15, 0.015, rng, true);
    }
    const map = analyse(x, SR);
    // Half and double time are both fair readings of this loop.
    expect(Math.min(Math.abs(map.bpm - 90), Math.abs(map.bpm - 180))).toBeLessThan(0.02);
    const late = map.charts.expert.notes.filter((n) => {
      const u = ((((n.t - 500) * 90) / 60000) % 0.5 + 0.5) % 0.5;
      return Math.abs(u - 1 / 3) < 0.02;
    });
    expect(late.length).toBeGreaterThan(40);
  });
});

describe('mapping habits of ranked charts', () => {
  const beatOf = (t: number) => (t - 500) / 500;
  let map: Beatmap;
  beforeAll(() => { map = analyse(track({ bpm: 120, offset: 0.5, seconds: 60, sixteenths: true, melody: true }), SR); });

  test('the pulse is always there', () => {
    for (const d of DIFFICULTIES) {
      const times = map.charts[d].notes.map((n) => Math.round(beatOf(n.t) * 4) / 4);
      const beats = new Set(times.filter((b) => Number.isInteger(b)));
      expect(beats.size).toBeGreaterThan(0.9 * 116);
    }
  });

  test('chords mark drums, not the hats between them', () => {
    for (const d of ['normal', 'hard', 'expert'] as const) {
      const rows = rowsOf(map.charts[d].notes);
      const share = (on: boolean) => {
        const some = rows.filter((r) => (Math.abs(beatOf(r[0].t) - Math.round(beatOf(r[0].t))) < 0.05) === on);
        return some.filter((r) => r.length > 1).length / Math.max(1, some.length);
      };
      expect(share(true)).toBeGreaterThan(0.3);
      expect(share(false)).toBeLessThan(0.5 * share(true));
    }
  });

  test('bars of the same music keep the same rhythm', () => {
    const { notes } = map.charts.hard;
    const bar = (m: number) => [...new Set(notes.map((n) => Math.round(beatOf(n.t) * 4) - 16 * m).filter((s) => s >= 0 && s < 16))].join();
    let same = 0;
    for (let m = 4; m < 24; m++) if (bar(m) === bar(m - 2)) same++;
    expect(same).toBeGreaterThan(12);
  });

  test('no lane is hammered', () => {
    for (const d of DIFFICULTIES) {
      const rows = rowsOf(map.charts[d].notes);
      for (let i = 1; i < rows.length; i++) {
        if (rows[i][0].t - rows[i - 1][0].t > 130) continue;
        const before = rows[i - 1].map((n) => n.lane);
        expect(rows[i].some((n) => before.includes(n.lane))).toBe(false);
      }
    }
  });
});

describe('demo song', () => {
  let map: Beatmap;
  let left: Float32Array, right: Float32Array;
  let mono: Float32Array;

  beforeAll(() => {
    ({ left, right } = renderDemo(44100));
    mono = left.map((v, i) => (v + right[i]) / 2);
    map = analyse(mono, 44100);
  });

  test('is loud but never clips, and has stereo width', () => {
    let peak = 0, side = 0;
    for (let i = 0; i < left.length; i++) {
      peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
      side += Math.abs(left[i] - right[i]);
    }
    expect(peak).toBeLessThanOrEqual(0.95);
    expect(peak).toBeGreaterThan(0.6);
    expect(side / left.length).toBeGreaterThan(0.005);
    expect(left.length / 44100).toBeGreaterThan(60);
  });

  test('has its tempo, phase and bars recognised', () => {
    expect(map.version).toBe(BEATMAP_VERSION);
    expect(map.bpm).toBe(128);
    expect(map.steady).toBe(true);
    expect(map.downbeat).toBe(0);
    expect(map.beats[0]).toBeLessThan(10);
  });

  test('charts are valid and reach the intended density', () => {
    checkInvariants(map);
    const { easy, normal, hard, expert } = map.charts;
    expect(Math.abs(easy.nps - 2.3)).toBeLessThan(0.5);
    expect(Math.abs(normal.nps - 4.6)).toBeLessThan(0.7);
    expect(Math.abs(hard.nps - 6.9)).toBeLessThan(0.9);
    expect(Math.abs(expert.nps - 9)).toBeLessThan(1.2);
    expect(expert.notes.some((n) => n.d > 0)).toBe(true);
  });

  test('drops are denser than the breakdown', () => {
    const bar = 1875;
    const inBars = (a: number, b: number) => map.charts.hard.notes.filter((n) => n.t >= a * bar - 20 && n.t < b * bar - 20).length / (b - a);
    expect(inBars(8, 16)).toBeGreaterThan(1.5 * inBars(16, 20));
  });

  test('energy contour and preview', () => {
    expect(map.energy).toHaveLength(200);
    expect(Math.max(...map.energy)).toBeLessThanOrEqual(1);
    expect(Math.min(...map.energy)).toBeGreaterThanOrEqual(0);
    expect(map.previewAt).toBeGreaterThan(8 * 1875 - 200);
  });

  test('is deterministic', () => {
    expect(analyse(mono, 44100)).toEqual(map);
  });

  test('reports progress in order', () => {
    const stages: string[] = [];
    analyse(mono.slice(0, 44100 * 8), 44100, (stage, ratio) => {
      expect(ratio).toBeGreaterThanOrEqual(0);
      expect(ratio).toBeLessThanOrEqual(1);
      if (stages[stages.length - 1] !== stage) stages.push(stage);
    });
    expect(stages).toEqual(['listening', 'tempo', 'charting']);
  });
});

describe('unusual input', () => {
  test('silence, emptiness and constant offset have no beat', () => {
    expect(() => analyse(new Float32Array(SR * 10), SR)).toThrow('no_beat');
    expect(() => analyse(new Float32Array(0), SR)).toThrow('no_beat');
    expect(() => analyse(new Float32Array(SR * 5).fill(NaN), SR)).toThrow('no_beat');
  });

  test('silence stays free of notes', () => {
    const x = new Float32Array(SR * 60);
    x.set(track({ bpm: 120, offset: 0, seconds: 20 }), 0);
    x.set(track({ bpm: 120, offset: 0, seconds: 20 }), SR * 40);
    const inside = analyse(x, SR).charts.expert.notes.filter((n) => n.t > 20500 && n.t < 39900);
    expect(inside).toHaveLength(0);
  });

  test('very short clips still get a chart', () => {
    for (const seconds of [0.4, 1.5, 4]) {
      const x = new Float32Array(Math.round(SR * seconds));
      for (let t = 0.1; t < seconds - 0.1; t += 0.5) click(x, t);
      const map = analyse(x, SR);
      expect(map.charts.easy.notes.length).toBeGreaterThan(0);
      expect(map.beats.length).toBeGreaterThan(1);
      checkInvariants(map);
    }
  });

  test('broken samples do not spread', () => {
    const x = track({ bpm: 120, offset: 0.3, seconds: 20 });
    for (let i = 1000; i < x.length; i += 5000) x[i] = i % 2 ? NaN : Infinity;
    const map = analyse(x, SR);
    checkInvariants(map);
    expect(map.energy.every(Number.isFinite)).toBe(true);
  });
});
