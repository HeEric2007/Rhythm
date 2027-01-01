/**
 * Clocks. Two sources of unevenness are removed here:
 *  - the audio clock advances in blocks and its reported position is noisy;
 *  - some browsers round requestAnimationFrame timestamps to 1 ms.
 * All values are milliseconds; "perf" is the performance.now() timeline.
 */

const WINDOW = 31;
const WARMUP = 9;
const SNAP_MS = 40;
/** Consecutive far-off samples needed before snapping, so one outlier cannot. */
const SNAP_SAMPLES = 4;
/** Song speed is never bent by more than this while correcting. */
const MAX_SLEW = 0.008;
/** Before the song starts nothing is judged, so errors can go faster. */
const LEAD_IN_SLEW = 0.04;
const SLEW_TIME_MS = 500;

/** Maps performance.now() time to the song time that is audible at that moment. */
export class SongClock {
  private readonly ring = new Float64Array(WINDOW);
  private readonly sorted = new Float64Array(WINDOW);
  private count = 0;
  private head = 0;
  private far = 0;
  private locked = false;
  /** audio time minus perf time: the raw estimate and the value in use. */
  private target = 0;
  private offset = 0;
  private originSong = 0;
  private originAudio = 0;
  /** Song time that passes per ms of audio. */
  private rate = 1;
  private lastPerf = -Infinity;
  private lastSong = -Infinity;
  /** Smoothed distance of the raw samples from the filtered clock. */
  jitterMs = 0;

  /** True once song time can be derived. Until then it stays at the start value. */
  get ready(): boolean {
    return this.locked || this.count > 0;
  }

  get warm(): boolean {
    return this.locked || this.count >= WARMUP;
  }

  /** How far the clock still has to slew, ms. */
  get errorMs(): number {
    return this.target - this.offset;
  }

  /** Forget the measurements, e.g. after the audio device was suspended. */
  reset(): void {
    this.count = 0;
    this.head = 0;
    this.far = 0;
    this.locked = false;
    this.jitterMs = 0;
  }

  /** Follow performance.now() exactly (no audio). Audio time is then perf time. */
  lock(): void {
    this.reset();
    this.locked = true;
    this.offset = 0;
    this.target = 0;
  }

  /** Declare that `songMs` is heard at audio time `audioMs`, and that the song runs at `rate` from there. */
  start(songMs: number, audioMs: number, rate = 1): void {
    this.originSong = songMs;
    this.originAudio = audioMs;
    this.rate = rate;
    this.lastSong = -Infinity;
  }

  /** Audio time `audioMs` was audible at `perfMs`. */
  addSample(perfMs: number, audioMs: number): void {
    if (this.locked) return;
    const raw = audioMs - perfMs;
    if (this.count >= WARMUP && Math.abs(raw - this.offset) > SNAP_MS) {
      if (++this.far < SNAP_SAMPLES) return;
      this.count = 0;
      this.head = 0;
    }
    this.far = 0;
    this.ring[this.head] = raw;
    this.head = (this.head + 1) % WINDOW;
    if (this.count < WINDOW) this.count++;
    this.target = this.median();
    if (this.count < WARMUP) this.offset = this.target;
    this.jitterMs += (Math.abs(raw - this.offset) - this.jitterMs) * 0.1;
  }

  /** Song time at any perf time; not clamped, so it is right for input events. */
  at(perfMs: number): number {
    if (!this.ready) return Math.max(this.originSong, this.lastSong);
    return this.originSong + (perfMs + this.offset - this.originAudio) * this.rate;
  }

  /** Audio time that is audible at a perf time, by the latest measurements. */
  heardAt(perfMs: number): number {
    return perfMs + this.target;
  }

  /** Audio time at which `songMs` is heard. */
  audioAt(songMs: number): number {
    return this.originAudio + (songMs - this.originSong) / this.rate;
  }

  /** Song time for a frame: advances the slew and never runs backwards. */
  frame(perfMs: number): number {
    const dt = perfMs - this.lastPerf;
    this.lastPerf = perfMs;
    if (!this.locked && this.count >= WARMUP && dt > 0 && dt < SLEW_TIME_MS) {
      const err = this.target - this.offset;
      const cap = dt * (this.lastSong < 0 ? LEAD_IN_SLEW : MAX_SLEW);
      const step = err * (dt / SLEW_TIME_MS);
      this.offset += step > cap ? cap : step < -cap ? -cap : step;
    }
    const song = this.at(perfMs);
    if (song > this.lastSong) this.lastSong = song;
    return this.lastSong;
  }

  private median(): number {
    const n = this.count;
    const s = this.sorted;
    for (let i = 0; i < n; i++) {
      const v = this.ring[i];
      let j = i - 1;
      while (j >= 0 && s[j] > v) {
        s[j + 1] = s[j];
        j--;
      }
      s[j + 1] = v;
    }
    const m = n >> 1;
    return n & 1 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
}

/** Evens out rounded frame timestamps by predicting them from the refresh period. */
export class FramePacer {
  private last = -1;
  private out = 0;
  private period = 0;

  reset(): void {
    this.last = -1;
    this.period = 0;
  }

  next(ts: number): number {
    const delta = ts - this.last;
    const first = this.last < 0;
    this.last = ts;
    if (first || delta > 250) return this.restart(ts, 0);
    if (delta <= 0) return this.out;
    if (this.period === 0) return this.restart(ts, delta);
    const frames = Math.max(1, Math.round(delta / this.period));
    const predicted = this.out + frames * this.period;
    const err = ts - predicted;
    // A changed refresh rate or a late frame: trust the timestamp again.
    if (Math.abs(err) > Math.min(2.5, this.period * 0.3)) return this.restart(ts, delta);
    this.period += (err / frames) * 0.01;
    this.out = predicted + err * 0.12;
    return this.out;
  }

  private restart(ts: number, period: number): number {
    this.period = period;
    this.out = ts > this.out || ts < this.out - 50 ? ts : this.out;
    return this.out;
  }
}
