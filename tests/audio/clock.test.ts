import { describe, expect, it } from 'vitest';
import { FramePacer, SongClock } from '../../src/audio/clock.ts';

function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) | 0;
    return (s >>> 0) / 4294967296;
  };
}

/** Audio device model: block-stepped, noisy, drifting, with latency. */
function device(options: { block: number; noise: number; ppm: number; latency: number; seed?: number }) {
  const rnd = random(options.seed ?? 7);
  const real = (perf: number): number => (perf - 1000) * (1 + options.ppm * 1e-6) - options.latency;
  return {
    real,
    read: (perf: number): number =>
      Math.floor(real(perf) / options.block) * options.block + options.block / 2 + (rnd() - 0.5) * 2 * options.noise,
  };
}

function run(clock: SongClock, dev: ReturnType<typeof device>, seconds: number, hz: number) {
  const songs: number[] = [];
  const perfs: number[] = [];
  let lastSample = -Infinity;
  for (let i = 0; i < seconds * hz; i++) {
    const perf = 1000 + (i * 1000) / hz;
    if (!clock.warm || perf - lastSample >= 100) {
      clock.addSample(perf + 0.4, dev.read(perf + 0.4));
      lastSample = perf;
    }
    songs.push(clock.frame(perf));
    perfs.push(perf);
  }
  return { songs, perfs };
}

describe('SongClock', () => {
  for (const hz of [60, 120, 144]) {
    it(`turns stepped, noisy timestamps into even motion at ${hz} Hz`, () => {
      const clock = new SongClock();
      const dev = device({ block: 10.67, noise: 3, ppm: 80, latency: 24 });
      clock.start(-1800, 0);
      const { songs, perfs } = run(clock, dev, 60, hz);
      let jitter = 0;
      let error = 0;
      const warm = hz / 2;
      for (let i = warm; i < songs.length; i++) {
        jitter = Math.max(jitter, Math.abs(songs[i] - songs[i - 1] - 1000 / hz));
        if (i > hz * 5) error = Math.max(error, Math.abs(songs[i] - (dev.real(perfs[i]) - 1800)));
      }
      expect(jitter).toBeLessThan(0.15);
      expect(error).toBeLessThan(5);
    });
  }

  it('never runs backwards, even when the device jumps back', () => {
    const clock = new SongClock();
    clock.start(0, 0);
    let last = -Infinity;
    const rnd = random(3);
    for (let i = 0; i < 2000; i++) {
      const perf = 1000 + i * 16.667;
      const jump = i > 800 ? -120 : 0;
      clock.addSample(perf, perf - 1000 + jump + (rnd() - 0.5) * 12);
      const song = clock.frame(perf);
      expect(song).toBeGreaterThanOrEqual(last);
      last = song;
    }
    expect(last).toBeCloseTo(1999 * 16.667 - 120, -1);
  });

  it('ignores a single outlier but snaps to a lasting change', () => {
    const clock = new SongClock();
    clock.start(0, 0);
    for (let i = 0; i < 40; i++) clock.addSample(i * 100, i * 100);
    clock.addSample(4000, 4900);
    expect(clock.at(4000)).toBeCloseTo(4000, 6);
    for (let i = 41; i < 46; i++) clock.addSample(i * 100, i * 100 + 180);
    expect(clock.at(5000)).toBeCloseTo(5180, 6);
  });

  it('slews small errors slowly', () => {
    const clock = new SongClock();
    clock.start(0, 0);
    for (let i = 0; i < 40; i++) clock.addSample(i * 100, i * 100);
    clock.frame(3900);
    for (let i = 40; i < 80; i++) clock.addSample(i * 100, i * 100 + 20);
    const before = clock.frame(3916);
    const after = clock.frame(3932);
    expect(after - before).toBeGreaterThan(16);
    expect(after - before).toBeLessThan(16.2);
  });

  it('waits at the start position until the first sample, and maps past events', () => {
    const clock = new SongClock();
    clock.start(-1800, 5000);
    expect(clock.frame(100)).toBe(-1800);
    clock.addSample(200, 5000);
    expect(clock.frame(200)).toBe(-1800);
    clock.frame(300);
    expect(clock.at(250)).toBeCloseTo(-1750, 9);
    expect(clock.audioAt(-1700)).toBe(5100);
  });

  it('holds its place when the measurements are thrown away', () => {
    const clock = new SongClock();
    clock.start(0, 0);
    clock.addSample(0, 0);
    clock.frame(500);
    clock.reset();
    expect(clock.at(900)).toBe(500);
  });

  for (const rate of [0.5, 0.75, 1.25, 1.5]) {
    it(`runs evenly at ${rate}x, and maps both ways`, () => {
      const clock = new SongClock();
      const dev = device({ block: 10.67, noise: 3, ppm: 80, latency: 24 });
      clock.start(-1800 * rate, 0, rate);
      const { songs, perfs } = run(clock, dev, 60, 60);
      let jitter = 0;
      let error = 0;
      for (let i = 30; i < songs.length; i++) {
        jitter = Math.max(jitter, Math.abs(songs[i] - songs[i - 1] - (1000 / 60) * rate));
        if (i > 300) error = Math.max(error, Math.abs(songs[i] - (dev.real(perfs[i]) - 1800) * rate));
      }
      expect(jitter).toBeLessThan(0.15 * rate);
      expect(error).toBeLessThan(5 * rate);
      // A note is heard at the audio time given for it.
      const perf = perfs[perfs.length - 1];
      const audio = clock.audioAt(clock.at(perf) + 300);
      expect(audio - clock.audioAt(clock.at(perf))).toBeCloseTo(300 / rate, 6);
    });
  }

  it('corrects an error in real time, so a slow song is not bent more', () => {
    const at = (rate: number): number => {
      const clock = new SongClock();
      clock.start(0, 0, rate);
      for (let i = 0; i < 40; i++) clock.addSample(i * 100, i * 100);
      clock.frame(3900);
      for (let i = 40; i < 80; i++) clock.addSample(i * 100, i * 100 + 20);
      return (clock.frame(4032) - 3900 * rate) / rate;
    };
    expect(at(0.5)).toBeCloseTo(at(1), 9);
    expect(at(1.5)).toBeCloseTo(at(1), 9);
  });

  it('starts at normal speed unless told otherwise', () => {
    const clock = new SongClock();
    clock.lock();
    clock.start(0, 1000, 0.5);
    expect(clock.frame(1100)).toBe(50);
    clock.start(0, 2000);
    expect(clock.frame(2100)).toBe(100);
  });

  it('follows performance time exactly when locked', () => {
    const clock = new SongClock();
    clock.lock();
    clock.start(-500, 1000);
    expect(clock.frame(1600)).toBe(100);
  });
});

describe('FramePacer', () => {
  for (const hz of [60, 90, 120]) {
    it(`evens out timestamps rounded to 1 ms at ${hz} Hz`, () => {
      const pacer = new FramePacer();
      const period = 1000 / hz;
      let previous = 0;
      let worst = 0;
      for (let i = 0; i < 3000; i++) {
        const out = pacer.next(Math.round(500 + i * period));
        if (i > hz * 3) worst = Math.max(worst, Math.abs(out - previous - period));
        previous = out;
      }
      expect(worst).toBeLessThan(0.25);
    });
  }

  it('passes exact timestamps through and accepts skipped frames', () => {
    const pacer = new FramePacer();
    let t = 0;
    for (let i = 0; i < 200; i++) {
      t += i % 50 === 49 ? 50 : 16.6667;
      expect(Math.abs(pacer.next(t) - t)).toBeLessThan(0.05);
    }
  });

  it('follows a changed refresh rate within a frame and never goes back', () => {
    const pacer = new FramePacer();
    let t = 0;
    let last = -1;
    for (let i = 0; i < 400; i++) {
      t += i < 200 ? 16.667 : 8.333;
      const out = pacer.next(t);
      expect(out).toBeGreaterThan(last);
      expect(Math.abs(out - t)).toBeLessThan(2.6);
      last = out;
    }
  });
});
