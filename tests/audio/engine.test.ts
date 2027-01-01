import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine } from '../../src/audio/engine.ts';

interface Started {
  buffer: unknown;
  rate: number;
  when: number;
  offset: number;
}

/** An audio device whose clock is set by hand, in step with performance.now(). */
let now = 0;
let started: Started[] = [];
/** How long a sound takes from the device to the ear. */
let latency = 0;

class FakeContext {
  state = 'running';
  sampleRate = 44100;
  destination = {};
  get currentTime(): number {
    return now / 1000;
  }
  getOutputTimestamp(): { performanceTime: number; contextTime: number } {
    return { performanceTime: now, contextTime: (now - latency) / 1000 };
  }
  addEventListener(): void {}
  createGain(): unknown {
    const param = { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {}, cancelAndHoldAtTime() {} };
    return { gain: param, connect() {}, disconnect() {} };
  }
  createBufferSource(): unknown {
    const node = {
      buffer: null,
      playbackRate: { value: 1 },
      connect() {},
      stop() {},
      start: (when: number, offset: number) => void started.push({ buffer: node.buffer, rate: node.playbackRate.value, when, offset }),
    };
    return node;
  }
}

const song = { duration: 100 } as AudioBuffer;

/** Lets time pass in frames of about 60 Hz. */
function pass(engine: AudioEngine, ms: number): void {
  const end = now + ms;
  while (now < end) {
    now = Math.min(end, now + 16);
    engine.sampleClock();
    engine.clock.frame(now);
  }
}

describe('AudioEngine at any speed', () => {
  beforeEach(() => {
    now = 5000;
    started = [];
    latency = 0;
    vi.stubGlobal('AudioContext', FakeContext);
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  for (const rate of [0.5, 0.75, 1, 1.25, 1.5]) {
    for (const copied of [false, true]) {
      it(`${rate}x ${copied ? 'from a copy' : 'by playing faster or slower'}: what is heard is what the clock says`, () => {
        const engine = new AudioEngine();
        const take = copied ? { buffer: { duration: 90 / rate } as AudioBuffer, rate, fromMs: 2000 } : song;
        engine.play(take, { atMs: 8000, leadInMs: 1000, rate });
        const [s] = started;
        // Heard at context time c: where the source is in its buffer, as song time.
        const heard = (c: number): number =>
          copied ? 2000 + (s.offset + (c - s.when) * s.rate) * 1000 * rate : (s.offset + (c - s.when) * s.rate) * 1000;
        expect(s.rate).toBe(copied ? 1 : rate);
        expect(s.when).toBeCloseTo(6, 9);
        // The silence before is as long as asked for, in real time.
        pass(engine, 1);
        expect(engine.positionMs()).toBeCloseTo(8000 - 999 * rate, 6);
        pass(engine, 4000);
        expect(engine.positionMs()).toBeCloseTo(heard(now / 1000), 3);
        expect(engine.positionMs()).toBeCloseTo(8000 + 3001 * rate, 3);
        // A sound for a note 300 ms of song time ahead.
        const note = engine.positionMs() + 300;
        expect(engine.contextTimeFor(note)).toBeCloseTo(now / 1000 + 0.3 / rate, 6);
        expect(heard(engine.contextTimeFor(note))).toBeCloseTo(note, 3);
      });
    }
  }

  it('counts the silence before the song in real time as well', () => {
    const engine = new AudioEngine();
    engine.play(song, { atMs: -600, leadInMs: 500, rate: 0.5 });
    expect(started[0]).toMatchObject({ when: 5 + 0.5 + 1.2, offset: 0 });
    pass(engine, 1700);
    expect(engine.positionMs()).toBeCloseTo(0, 6);
  });

  for (const [late, rate] of [[0, 1], [80, 1], [200, 1.5]]) {
    it(`is heard at the agreed moment on a device that is ${late} ms late, at ${rate}x`, () => {
      latency = late;
      const engine = new AudioEngine();
      void engine.context;
      pass(engine, 300);
      const at = now + 1000;
      engine.play(song, { atMs: 0, heardAt: at, rate });
      expect(started[0].offset).toBe(0);
      expect(started[0].when * 1000 + late).toBeCloseTo(at, 6);
      pass(engine, 3000);
      expect(engine.positionMs()).toBeCloseTo(2000 * rate, 3);
    });

    it(`joins a song that began 5 seconds ago, ${late} ms late, at ${rate}x`, () => {
      latency = late;
      const engine = new AudioEngine();
      void engine.context;
      pass(engine, 300);
      const at = now - 5000;
      engine.play(song, { atMs: 0, heardAt: at, rate });
      const [s] = started;
      const heard = (perf: number): number => (s.offset + ((perf - late) / 1000 - s.when) * s.rate) * 1000;
      expect(s.when).toBeCloseTo(now / 1000 + 0.02, 6);
      pass(engine, 1000);
      expect(heard(now)).toBeCloseTo(6000 * rate, 3);
      expect(engine.positionMs()).toBeCloseTo(6000 * rate, 3);
    });
  }

  it('pauses and goes on at the same speed', () => {
    const engine = new AudioEngine();
    engine.play(song, { atMs: 0, leadInMs: 20, rate: 1.5 });
    pass(engine, 2020);
    expect(engine.pause()).toBeCloseTo(3000, 3);
    pass(engine, 700);
    expect(engine.positionMs()).toBeCloseTo(3000, 3);
    engine.resume({ leadInMs: 100 });
    expect(started[1]).toMatchObject({ rate: 1.5 });
    expect(started[1].offset).toBeCloseTo(3, 5);
    pass(engine, 1100);
    expect(engine.positionMs()).toBeCloseTo(4500, 3);
  });

  it('waits for a copy that starts later in the song', () => {
    const engine = new AudioEngine();
    engine.play({ buffer: song, rate: 0.5, fromMs: 1000 }, { atMs: 800, leadInMs: 100, rate: 0.5 });
    expect(started[0].offset).toBe(0);
    expect(started[0].when).toBeCloseTo(5 + 0.1 + 0.4, 9);
  });
});
