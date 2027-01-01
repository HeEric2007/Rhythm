import { describe, expect, it } from 'vitest';
import { Autoplay } from '../../src/game/autoplay.ts';
import { ChartData, NoteState } from '../../src/game/chart-data.ts';
import { gradeFor, Judge, judgementFor } from '../../src/game/judge.ts';
import type { Lane, Note } from '../../src/types.ts';

type Event = { j: number; lane: number; error: number; tail: boolean };

function setup(notes: [t: number, lane: number, d?: number][]) {
  const events: Event[] = [];
  const breaks: number[] = [];
  const data = new ChartData({ notes: notes.map(([t, lane, d = 0]): Note => ({ t, lane: lane as Lane, d })) });
  const judge = new Judge(data, {
    onJudge: (j, lane, error, tail) => void events.push({ j, lane, error, tail }),
    onComboBreak: (combo) => void breaks.push(combo),
  });
  const kinds = (): number[] => events.map((e) => e.j);
  return { data, judge, events, breaks, kinds, result: () => judge.result('demo', 'hard') };
}

function denseChart(count: number): [number, number, number][] {
  const notes: [number, number, number][] = [];
  const free = [0, 0, 0, 0];
  for (let i = 0; i < count; i++) {
    const t = 500 + i * 90;
    const lane = (i * 7 + (i >> 3)) % 4;
    if (free[lane] > t) continue;
    const d = i % 9 === 0 ? 400 : 0;
    notes.push([t, lane, d]);
    free[lane] = t + d + 60;
  }
  return notes;
}

describe('windows', () => {
  it('are symmetric and inclusive', () => {
    for (const sign of [1, -1]) {
      expect([0, 38, 38.1, 68, 68.1, 105, 105.1, 140, 140.1].map((e) => judgementFor(sign * e))).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4]);
    }
  });

  it('ignores presses that are too early, without a penalty', () => {
    const s = setup([[1000, 0]]);
    expect(s.judge.press(0, 859)).toBe(false);
    expect(s.events).toEqual([]);
    expect(s.judge.press(0, 860)).toBe(true);
    expect(s.kinds()).toEqual([3]);
  });

  it('ignores presses in a lane without notes', () => {
    const s = setup([[1000, 0]]);
    expect(s.judge.press(2, 1000)).toBe(false);
    expect(s.judge.judged).toBe(0);
  });

  it('misses a note that is more than 140 ms overdue', () => {
    const s = setup([[1000, 0]]);
    s.judge.advance(1156);
    expect(s.events).toEqual([]);
    s.judge.advance(1157);
    expect(s.kinds()).toEqual([4]);
    expect(s.data.state[0]).toBe(NoteState.Missed);
    expect(s.result().errors).toEqual([]);
  });

  it('accepts an event that is older than the last frame', () => {
    const s = setup([[1000, 0]]);
    s.judge.advance(1150);
    s.judge.press(0, 1139);
    expect(s.kinds()).toEqual([3]);
  });

  it('judges the earliest unjudged note of the lane', () => {
    const s = setup([[1000, 1], [1100, 1]]);
    s.judge.press(1, 1060);
    expect(s.events[0]).toMatchObject({ j: 1, error: 60 });
    s.judge.press(1, 1095);
    expect(s.events[1]).toMatchObject({ j: 0, error: -5 });
  });

  it('turns an overdue note into a miss before judging the next', () => {
    const s = setup([[1000, 1], [1100, 1]]);
    s.judge.press(1, 1116);
    expect(s.kinds()).toEqual([4, 0]);
  });

  it('does not spend a perfect press on a note that was skipped just before', () => {
    for (const gap of [117, 140, 157]) {
      for (const error of [-37, 0, 37]) {
        const s = setup([[1000, 1], [1000 + gap, 1]]);
        s.judge.press(1, 1000 + gap + error);
        expect(s.kinds()).toEqual([4, 0]);
      }
    }
  });
});

describe('holds', () => {
  it('scores head and tail when held to the end', () => {
    const s = setup([[1000, 0, 500]]);
    s.judge.press(0, 1050);
    expect(s.data.state[0]).toBe(NoteState.Holding);
    s.judge.advance(1515);
    expect(s.kinds()).toEqual([1]);
    s.judge.advance(1516);
    expect(s.events[1]).toMatchObject({ j: 0, tail: true, error: 0 });
    s.judge.release(0, 1900);
    expect(s.judge.judged).toBe(2);
    expect(s.judge.maxCombo).toBe(2);
  });

  it('forgives a release up to 135 ms early', () => {
    const s = setup([[1000, 0, 500]]);
    s.judge.press(0, 1000);
    s.judge.release(0, 1365);
    expect(s.kinds()).toEqual([0, 0]);
  });

  it('breaks the combo when released earlier, and cannot be caught again', () => {
    const s = setup([[1000, 0, 500]]);
    s.judge.press(0, 1000);
    s.judge.release(0, 1364);
    expect(s.kinds()).toEqual([0, 4]);
    expect(s.breaks).toEqual([1]);
    expect(s.data.state[0]).toBe(NoteState.Dropped);
    expect(s.judge.press(0, 1410)).toBe(false);
    s.judge.advance(2000);
    expect(s.judge.judged).toBe(2);
  });

  it('misses the tail together with the head', () => {
    const s = setup([[1000, 0, 500]]);
    s.judge.advance(1200);
    expect(s.kinds()).toEqual([4, 4]);
    expect(s.events.map((e) => e.tail)).toEqual([false, true]);
    s.judge.press(0, 1300);
    s.judge.advance(1600);
    expect(s.judge.complete).toBe(true);
    expect(s.judge.judged).toBe(2);
  });

  it('lets a second finger take the next note as the hold ends', () => {
    const s = setup([[1000, 0, 500], [1540, 0]]);
    s.judge.press(0, 1000);
    expect(s.judge.press(0, 1300)).toBe(false);
    s.judge.press(0, 1490);
    expect(s.kinds()).toEqual([0, 0, 1]);
  });

  it('can be caught again after a pause, and is lost otherwise', () => {
    for (const caught of [true, false]) {
      const s = setup([[1000, 0, 2000]]);
      s.judge.press(0, 1000);
      s.judge.advance(1500);
      s.judge.suspend(1500);
      s.judge.release(0, 1500);
      expect(s.kinds()).toEqual([0]);
      // The song is rewound: nothing before 1500 may be judged again.
      s.judge.advance(300);
      expect(s.judge.press(0, 400)).toBe(true);
      if (!caught) s.judge.release(0, 600);
      s.judge.advance(1600);
      expect(s.kinds()).toEqual([0]);
      s.judge.advance(3016);
      expect(s.kinds()).toEqual([0, caught ? 0 : 4]);
    }
  });
});

describe('score', () => {
  it('is exactly 1,000,000 for a perfect play, at any frame rate', () => {
    for (const step of [4.1, 16.667, 100, 900]) {
      const s = setup(denseChart(1234));
      const bot = new Autoplay(s.data, s.judge);
      for (let t = 0; t < s.data.lastEnd + 1000; t += step) {
        bot.step(t);
        s.judge.advance(t);
      }
      const r = s.result();
      expect(r.score).toBe(1_000_000);
      expect(r.accuracy).toBe(1);
      expect(r.grade).toBe('SS');
      expect(r.fullCombo).toBe(true);
      expect(r.maxCombo).toBe(s.data.units);
      expect(r.counts).toEqual([s.data.units, 0, 0, 0, 0]);
      expect(r.errors).toHaveLength(s.data.count);
    }
  });

  it('is 850,000 by accuracy and 150,000 by combo', () => {
    const s = setup([[0, 0], [500, 0], [1000, 0], [1500, 0]]);
    s.judge.press(0, 0); // perfect
    s.judge.press(0, 550); // great
    s.judge.advance(1300); // miss
    s.judge.press(0, 1590); // good
    const r = s.result();
    expect(r.accuracy).toBeCloseTo((1 + 0.9 + 0 + 0.6) / 4, 12);
    expect(r.maxCombo).toBe(2);
    expect(r.score).toBe(Math.round((850_000 * 2.5) / 4 + (150_000 * 2) / 4));
    expect(r.counts).toEqual([1, 1, 1, 0, 1]);
    expect(r.errors).toEqual([0, 50, 90]);
    expect(r.fullCombo).toBe(false);
  });

  it('never decreases, and ok keeps the combo', () => {
    const s = setup(denseChart(200));
    let last = 0;
    for (let i = 0; i < s.data.count; i++) {
      if (i % 11 !== 5) s.judge.press(s.data.lanes[i], s.data.times[i] + ((i * 37) % 280) - 140);
      expect(s.judge.score).toBeGreaterThanOrEqual(last);
      last = s.judge.score;
    }
    const ok = setup([[0, 0], [500, 0]]);
    ok.judge.press(0, 120);
    ok.judge.press(0, 380);
    expect(ok.judge.combo).toBe(2);
  });

  it('handles an empty chart', () => {
    const r = setup([]).result();
    expect([r.score, r.accuracy, r.fullCombo, r.grade]).toEqual([0, 0, false, 'D']);
  });

  it('starts clean after reset', () => {
    const s = setup(denseChart(50));
    s.judge.advance(Infinity);
    s.judge.reset();
    expect(s.data.state.every((v) => v === NoteState.Pending)).toBe(true);
    new Autoplay(s.data, s.judge).step(Infinity);
    s.judge.advance(Infinity);
    expect(s.judge.score).toBe(1_000_000);
  });
});

describe('song speed', () => {
  // The judge at 0.75x must do to song times exactly what it does at 1x to the times the player feels.
  for (const rate of [0.5, 0.75, 1.25, 1.5]) {
    it(`is as strict as ever in real time at ${rate}x`, () => {
      const notes = denseChart(300).map(([t, lane, d]): [number, number, number] => [t * 8, lane, d * 8]);
      const real = setup(notes.map(([t, lane, d]) => [t / rate, lane, d / rate]));
      const song = setup(notes);
      song.judge.rate = rate;
      song.judge.reset();
      const play = (s: typeof real, k: number): void => {
        notes.forEach(([t, lane, d], i) => {
          if (i % 17 === 3) return;
          // Offsets and lengths of time are what the player's hands do: real ms.
          s.judge.press(lane, (t / rate + ((i * 53) % 270) - 130) * k);
          s.judge.advance((t / rate + 20) * k);
          if (i === 90) s.judge.suspend((t / rate + 30) * k);
          s.judge.release(lane, (t / rate + (d ? d / rate - ((i * 31) % 200) : 40)) * k);
        });
        s.judge.advance(Infinity);
      };
      play(real, 1);
      play(song, rate);
      const clean = (r: ReturnType<typeof real.result>) => ({ ...r, playedAt: 0, errors: r.errors.map((e) => Math.round(e)) });
      expect(clean(song.result())).toEqual(clean(real.result()));
      expect(song.kinds()).toEqual(real.kinds());
      expect(new Set(song.kinds()).size).toBe(5);
    });
  }
});

describe('grades', () => {
  it('follow the score, so that the gauge on screen never lies', () => {
    const scores = [0, 549_999, 550_000, 700_000, 799_999, 800_000, 900_000, 979_999, 980_000, 1_000_000];
    expect(scores.map(gradeFor)).toEqual(['D', 'D', 'C', 'B', 'B', 'A', 'S', 'S', 'SS', 'SS']);
  });
});

describe('determinism', () => {
  it('gives the same result whatever the frame rate', () => {
    const notes = denseChart(400);
    const play = (step: number, delay: number): unknown => {
      const s = setup(notes);
      const inputs: [number, number, boolean][] = [];
      notes.forEach(([t, lane, d], i) => {
        if (i % 13 === 6) return;
        const at = t + ((i * 53) % 170) - 80;
        inputs.push([at, lane, true], [t + Math.max(40, d - ((i * 31) % 160)), lane, false]);
      });
      inputs.sort((a, b) => a[0] - b[0]);
      let next = 0;
      for (let t = 0; t < s.data.lastEnd + 500; t += step) {
        // Events reach the game late, after frames that are newer than them.
        while (next < inputs.length && inputs[next][0] <= t - delay) {
          const [at, lane, down] = inputs[next++];
          if (down) s.judge.press(lane, at);
          else s.judge.release(lane, at);
        }
        s.judge.advance(t);
      }
      return { ...s.result(), playedAt: 0 };
    };
    const reference = play(1, 0);
    expect(play(6.94, 5)).toEqual(reference);
    expect(play(16.667, 0)).toEqual(reference);
    expect(play(16.667, 12)).toEqual(reference);
  });
});
