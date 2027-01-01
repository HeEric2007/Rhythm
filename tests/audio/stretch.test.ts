import { afterEach, describe, expect, it, vi } from 'vitest';
import { stretch } from '../../src/audio/stretch.ts';
import { asRecorded, makeTake } from '../../src/audio/speed.ts';

const SR = 44100;
const RATES = [0.5, 0.75, 1.25, 1.5];

const rms = (x: ArrayLike<number>, from: number, to: number): number => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += x[i] * x[i];
  return Math.sqrt(sum / (to - from));
};

/** Strength of one pitch in a second of sound. */
function tone(x: ArrayLike<number>, hz: number, from: number): number {
  let c = 0;
  let s = 0;
  for (let i = 0; i < SR; i++) {
    c += x[from + i] * Math.cos((2 * Math.PI * hz * i) / SR);
    s += x[from + i] * Math.sin((2 * Math.PI * hz * i) / SR);
  }
  return (2 * Math.hypot(c, s)) / SR;
}

/** Two held notes with a drum hit every 250 ms. */
function music(seconds: number): { sound: Float32Array<ArrayBuffer>; hits: number[] } {
  const sound = new Float32Array(seconds * SR);
  for (let i = 0; i < sound.length; i++) sound[i] = 0.12 * Math.sin((2 * Math.PI * 330 * i) / SR) + 0.1 * Math.sin((2 * Math.PI * 441 * i) / SR);
  const hits: number[] = [];
  for (let at = 11025; at + 3000 < sound.length; at += 11025 + 29) {
    hits.push(at);
    for (let i = 0; i < 1500; i++) sound[at + i] += 0.4 * (((i * 7919) % 201) / 100 - 1) * Math.exp(-i / 360);
  }
  return { sound, hits };
}

/** Twice the difference leaves only what is sharp. */
const sharp = (x: Float32Array): Float32Array => x.map((v, i) => (i > 1 ? v - 2 * x[i - 1] + x[i - 2] : 0));

/** How far from `to` the sound at `at` is found again, in ms. */
function shift(original: Float32Array, at: number, copy: Float32Array, to: number): number {
  let best = -Infinity;
  let found = 0;
  for (let d = -900; d <= 900; d++) {
    let sum = 0;
    for (let i = -40; i < 400; i++) sum += original[at + i] * (copy[to + d + i] ?? 0);
    if (sum > best) {
      best = sum;
      found = d;
    }
  }
  return (found / SR) * 1000;
}

describe('stretch', () => {
  const { sound, hits } = music(6);

  for (const rate of RATES) {
    it(`puts every hit where the beat is at ${rate}x`, () => {
      const [copy] = stretch([sound], SR, rate);
      expect(copy.length).toBe(Math.round(sound.length / rate));
      const a = sharp(sound);
      const b = sharp(copy);
      for (const at of hits) expect(Math.abs(shift(a, at, b, Math.round(at / rate)))).toBeLessThan(1.5);
    });
  }

  it('keeps pitch and loudness', () => {
    const held = new Float32Array(SR * 4).map((_, i) => 0.2 * Math.sin((2 * Math.PI * 220 * i) / SR) + 0.15 * Math.sin((2 * Math.PI * 1318 * i) / SR));
    for (const rate of RATES) {
      const [copy] = stretch([held], SR, rate);
      const at = Math.round(copy.length / 4);
      expect(tone(copy, 220, at)).toBeCloseTo(0.2, 1);
      expect(tone(copy, 1318, at)).toBeCloseTo(0.15, 1);
      expect(tone(copy, 220 * rate, at)).toBeLessThan(0.01);
      for (let part = 1; part < 9; part++) {
        const from = Math.floor((copy.length * part) / 10);
        expect(rms(copy, from, from + 4410)).toBeCloseTo(rms(held, 0, SR), 1);
      }
    }
  });

  it('keeps left and right apart and together', () => {
    const silent = new Float32Array(sound.length);
    const [left, right] = stretch([sound, silent], SR, 0.75);
    expect(rms(left, 0, left.length)).toBeGreaterThan(0.1);
    expect(rms(right, 0, right.length)).toBeLessThan(1e-6);
    const [a, b] = stretch([sound, sound], SR, 1.25);
    for (let i = 0; i < a.length; i += 97) expect(a[i]).toBeCloseTo(b[i], 5);
  });

  it('never goes beyond full volume', () => {
    const loud = sound.map((v) => Math.max(-1, Math.min(1, v * 3)));
    for (const v of stretch([loud], SR, 0.7)[0]) expect(Math.abs(v)).toBeLessThanOrEqual(1);
  });

  it('copes with silence and with next to nothing', () => {
    expect(stretch([new Float32Array(SR)], SR, 0.5)[0].every((v) => v === 0)).toBe(true);
    expect(stretch([new Float32Array(10)], SR, 0.5)[0]).toHaveLength(20);
  });
});

/** Just enough of the browser's AudioBuffer. */
class FakeBuffer {
  readonly data: Float32Array<ArrayBuffer>[];
  readonly length: number;
  readonly sampleRate: number;
  readonly numberOfChannels: number;

  constructor(o: { length: number; numberOfChannels: number; sampleRate: number }) {
    this.length = o.length;
    this.sampleRate = o.sampleRate;
    this.numberOfChannels = o.numberOfChannels;
    this.data = Array.from({ length: o.numberOfChannels }, () => new Float32Array(o.length));
  }

  getChannelData(c: number): Float32Array<ArrayBuffer> {
    return this.data[c];
  }
}

/** Runs the same code as the worker, without one. */
class FakeWorker {
  static started = 0;
  static broken = false;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  private dead = false;

  async postMessage(data: { channels: Float32Array[]; sampleRate: number; rate: number }): Promise<void> {
    FakeWorker.started++;
    await Promise.resolve();
    if (this.dead) return;
    if (FakeWorker.broken) return this.onerror?.({ message: 'no' });
    this.onmessage?.({ data: { type: 'done', channels: stretch(data.channels, data.sampleRate, data.rate) } });
  }

  terminate(): void {
    this.dead = true;
  }
}

describe('makeTake', () => {
  const setup = (seconds: number) => {
    vi.stubGlobal('AudioBuffer', FakeBuffer);
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    FakeWorker.started = 0;
    FakeWorker.broken = false;
    const { sound, hits } = music(seconds);
    const song = new FakeBuffer({ length: sound.length, numberOfChannels: 1, sampleRate: SR });
    song.data[0].set(sound);
    return { song: song as unknown as AudioBuffer, sound, hits };
  };
  afterEach(() => vi.unstubAllGlobals());

  it('joins what several workers made without moving a hit', async () => {
    const { song, sound, hits } = setup(50);
    const take = await makeTake(song, 0.75).take;
    expect(FakeWorker.started).toBeGreaterThan(1);
    expect(take).toMatchObject({ rate: 0.75, fromMs: 0 });
    const copy = take.buffer.getChannelData(0);
    expect(copy.length).toBe(Math.round(sound.length / 0.75));
    const a = sharp(sound);
    const b = sharp(copy);
    for (const at of hits) expect(Math.abs(shift(a, at, b, Math.round(at / 0.75)))).toBeLessThan(1.5);
    for (let from = SR; from + SR < copy.length; from += 4410) expect(rms(copy, from, from + 4410)).toBeGreaterThan(0.08);
  }, 20000);

  it('makes only the part that is asked for, and says where it starts', async () => {
    const { song, sound, hits } = setup(20);
    const take = await makeTake(song, 1.25, 8000, 12000).take;
    expect(take.fromMs).toBeCloseTo(8000, 1);
    expect(take.buffer.length).toBeCloseTo((4 * SR) / 1.25, -1);
    const a = sharp(sound);
    const b = sharp(take.buffer.getChannelData(0));
    for (const at of hits.filter((h) => h > 8.1 * SR && h < 11.9 * SR)) {
      expect(Math.abs(shift(a, at, b, Math.round((at - 8 * SR) / 1.25)))).toBeLessThan(1.5);
    }
  });

  it('remembers the last one, and needs nothing at normal speed', async () => {
    const { song } = setup(3);
    expect(await makeTake(song, 1).take).toEqual(asRecorded(song));
    expect(FakeWorker.started).toBe(0);
    const first = makeTake(song, 0.8);
    expect(makeTake(song, 0.8)).toBe(first);
    expect(makeTake(song, 0.9)).not.toBe(first);
  });

  it('falls back to the song itself when no copy can be made', async () => {
    const { song } = setup(3);
    FakeWorker.broken = true;
    expect(await makeTake(song, 0.6).take).toEqual(asRecorded(song));
  });
});
