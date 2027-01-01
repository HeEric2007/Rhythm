import { SongClock } from './clock.ts';
import type { Take } from './speed.ts';

export interface PlayOptions {
  /** Song time from which audio is heard. Negative = silence until 0. */
  atMs: number;
  /** Silence before `atMs`, in real time: song time starts at `atMs - leadInMs * rate`. */
  leadInMs?: number;
  /**
   * Instead of a lead-in: when `atMs` is heard, on the timeline of performance.now(). If that has passed, the song
   * starts where it would be by now. Call settleClock() first.
   */
  heardAt?: number;
  /** Speed of the song: song time that passes in a second of real time. Default 1. */
  rate?: number;
  /** Slider value 0 to 1. Keeps the current music volume when omitted. */
  volume?: number;
  fadeInMs?: number;
}

export interface Preview {
  stop(fadeMs?: number): void;
  /** Song time being heard; follows the loop. */
  positionMs(): number;
}

const ANALYSIS_RATE = 22050;
const HEADROOM_MS = 20;
const SETTLE_LIMIT_MS = 1000;
const RAMP_S = 0.01;
const PREVIEW_FADE_S = 0.4;

interface Voice {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

/** Sliders are perceptual, gains are linear. */
const taper = (v: number): number => {
  const c = Math.min(1, Math.max(0, v));
  return c * c;
};

export class AudioEngine {
  /** Song position; only meaningful between play() and stop(). */
  readonly clock = new SongClock();
  private ctx: AudioContext | null = null;
  private musicBus!: GainNode;
  private effectsBus!: GainNode;
  private voice: Voice | null = null;
  private music: Take | null = null;
  private rate = 1;
  private pausedAt: number | null = null;
  private lastSample = -Infinity;
  private samplingSince = 0;
  private lastContextTime = -1;
  private sampleSource: 'none' | 'stamp' | 'estimate' = 'none';
  private musicVolume = 0.8;
  private effectsVolume = 0.6;
  private readonly listeners = new Set<(running: boolean) => void>();

  private preview: Voice | null = null;
  private previewId = 0;
  private previewTimer: ReturnType<typeof setTimeout> | undefined;

  /** Created on first use so that no context exists before it is needed. */
  get context(): AudioContext {
    if (this.ctx) return this.ctx;
    const session = (navigator as { audioSession?: { type: string } }).audioSession;
    // Without this iOS mutes Web Audio when the ring switch is off.
    if (session) session.type = 'playback';
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    this.ctx = ctx;
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = taper(this.musicVolume);
    this.musicBus.connect(ctx.destination);
    this.effectsBus = ctx.createGain();
    this.effectsBus.gain.value = taper(this.effectsVolume);
    this.effectsBus.connect(ctx.destination);
    ctx.addEventListener('statechange', () => {
      // The relation between both clocks is lost whenever the device stops.
      this.clock.reset();
      this.lastSample = -Infinity;
      this.sampleSource = 'none';
      for (const fn of this.listeners) fn(ctx.state === 'running');
    });
    return ctx;
  }

  get effects(): GainNode {
    void this.context;
    return this.effectsBus;
  }

  get running(): boolean {
    return this.ctx?.state === 'running';
  }

  get playing(): boolean {
    return this.voice !== null;
  }

  /** Called with false when the OS suspends or interrupts audio. Returns the unsubscriber. */
  onStateChange(fn: (running: boolean) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Call from a user gesture. Resolves to whether audio is running. */
  async unlock(): Promise<boolean> {
    const ctx = this.context;
    if (ctx.state === 'running') return true;
    const silent = ctx.createBufferSource();
    silent.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    silent.connect(ctx.destination);
    silent.start();
    // resume() stays pending without a gesture; never let the caller hang on it.
    await Promise.race([
      ctx.resume().catch(() => undefined),
      new Promise((done) => setTimeout(done, 700)),
    ]);
    return this.running;
  }

  /** The input is left usable (decodeAudioData would detach it). */
  async decode(data: Blob | ArrayBuffer): Promise<AudioBuffer> {
    const bytes = data instanceof Blob ? await data.arrayBuffer() : data.slice(0);
    return this.context.decodeAudioData(bytes);
  }

  /** Mono at 22050 Hz; sample 0 is song time 0. */
  async toAnalysisMono(buffer: AudioBuffer): Promise<Float32Array<ArrayBuffer>> {
    return (await toAnalysisRate(buffer, 1)).getChannelData(0);
  }

  /** The same with left and right apart. */
  async toAnalysisStereo(buffer: AudioBuffer): Promise<[Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>]> {
    const both = await toAnalysisRate(buffer, 2);
    return [both.getChannelData(0), both.getChannelData(1)];
  }

  /** `music` is the song itself, or a copy made for (about) the speed it is played at. */
  play(music: AudioBuffer | Take, options: PlayOptions): void {
    const ctx = this.context;
    this.stop();
    this.stopPreview(150);
    if (options.volume !== undefined) this.setMusicVolume(options.volume);
    const { rate = 1 } = options;
    let { atMs } = options;
    const take = 'buffer' in music ? music : { buffer: music, rate: 1, fromMs: 0 };
    const now = ctx.currentTime;
    // A few ms of scheduling headroom, or the first block would be cut.
    let leadS = Math.max(HEADROOM_MS, options.leadInMs ?? 0) / 1000;
    if (options.heardAt !== undefined) {
      // Without a measurement the time on the way to the ear is left out, but the song starts about then.
      leadS = this.clock.ready ? this.clock.heardAt(options.heardAt) / 1000 - now : (options.heardAt - performance.now()) / 1000;
      const late = Math.max(0, HEADROOM_MS / 1000 - leadS);
      atMs += late * 1000 * rate;
      leadS += late;
    }
    const when = now + leadS + Math.max(0, take.fromMs - atMs) / rate / 1000;
    /** Seconds into the copy. */
    const from = Math.max(0, atMs - take.fromMs) / take.rate / 1000;
    this.music = take;
    this.rate = rate;
    this.pausedAt = null;
    this.clock.start(atMs - leadS * 1000 * rate, now * 1000, rate);
    const gain = ctx.createGain();
    gain.connect(this.musicBus);
    const src = ctx.createBufferSource();
    src.buffer = take.buffer;
    src.playbackRate.value = rate / take.rate;
    src.connect(gain);
    const fade = (options.fadeInMs ?? (from > 0 ? RAMP_S * 1000 : 0)) / 1000;
    if (fade > 0) {
      gain.gain.setValueAtTime(0, when);
      gain.gain.linearRampToValueAtTime(1, when + fade);
    }
    if (from < take.buffer.duration) src.start(when, from);
    this.voice = { source: src, gain };
  }

  /** Returns the song time at which it paused. */
  pause(fadeMs = RAMP_S * 1000): number {
    if (this.pausedAt !== null) return this.pausedAt;
    const at = this.clock.at(performance.now());
    this.release(this.voice, fadeMs / 1000);
    this.voice = null;
    this.pausedAt = at;
    return at;
  }

  resume(options: Partial<PlayOptions> = {}): void {
    if (this.pausedAt === null || !this.music) return;
    this.play(this.music, { atMs: this.pausedAt, rate: this.rate, ...options });
  }

  stop(fadeMs = RAMP_S * 1000): void {
    this.release(this.voice, fadeMs / 1000);
    this.voice = null;
    this.pausedAt = null;
  }

  /** Audible song time, ms; negative during a lead-in. */
  positionMs(perfMs: number = performance.now()): number {
    return this.pausedAt ?? this.clock.at(perfMs);
  }

  /** Context time (s) at which a sound must start to be heard at `songMs`. */
  contextTimeFor(songMs: number): number {
    return this.clock.audioAt(songMs) / 1000;
  }

  /** Resolves once it is known when a sound will be heard, or after a second. For starting at an exact moment. */
  async settleClock(): Promise<void> {
    const end = performance.now() + SETTLE_LIMIT_MS;
    this.sampleClock();
    while (!this.clock.warm && performance.now() < end) {
      await new Promise((done) => setTimeout(done, 10));
      this.sampleClock();
    }
  }

  /** Feed the clock; call once per frame. Measures at most 10 times a second once warm. */
  sampleClock(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const now = performance.now();
    const gap = now - this.lastSample;
    if (this.clock.warm && gap < 100) return;
    // The state is "running" some 80 ms before the device is: wait until time moves.
    if (ctx.currentTime === this.lastContextTime) return;
    this.lastContextTime = ctx.currentTime;
    if (gap > 5000) {
      this.clock.reset();
      this.sampleSource = 'none';
      this.samplingSince = now;
    }
    const stamp = ctx.getOutputTimestamp?.();
    this.lastSample = now;
    // Browsers report zeros or stale pairs at first; some never report anything else.
    if (
      stamp?.performanceTime && stamp.contextTime &&
      Math.abs(now - stamp.performanceTime) < 300 &&
      Math.abs(ctx.currentTime - stamp.contextTime) < 1
    ) {
      this.addSample('stamp', stamp.performanceTime, stamp.contextTime);
    } else if (!stamp || now - this.samplingSince > 400) {
      this.addSample('estimate', now, ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0));
    }
  }

  /** The two sources disagree by some ms, so they are never mixed. */
  private addSample(from: 'stamp' | 'estimate', perfMs: number, audioS: number): void {
    if (from === 'estimate' && this.sampleSource === 'stamp') return;
    if (from !== this.sampleSource) this.clock.reset();
    this.sampleSource = from;
    this.clock.addSample(perfMs, audioS * 1000);
  }

  setMusicVolume(v: number): void {
    this.musicVolume = v;
    if (this.ctx) this.musicBus.gain.setTargetAtTime(taper(v), this.ctx.currentTime, 0.015);
  }

  setEffectsVolume(v: number): void {
    this.effectsVolume = v;
    if (this.ctx) this.effectsBus.gain.setTargetAtTime(taper(v), this.ctx.currentTime, 0.015);
  }

  /**
   * Loops a passage for the menu, fading at both ends. Replaces a running preview.
   * The handle only ever stops its own preview.
   */
  playPreview(buffer: AudioBuffer, fromMs: number, volume = this.musicVolume, lengthMs = 20000): Preview {
    this.stopPreview();
    this.setMusicVolume(volume);
    const ctx = this.context;
    const from = Math.min(Math.max(0, fromMs / 1000), Math.max(0, buffer.duration - 4));
    const length = Math.min(lengthMs / 1000, buffer.duration - from);
    const id = ++this.previewId;
    let startedAt = ctx.currentTime;
    const handle: Preview = {
      stop: (fadeMs) => {
        if (id === this.previewId) this.stopPreview(fadeMs);
      },
      positionMs: () => {
        const heard = ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0) - startedAt;
        return (from + Math.min(length, Math.max(0, heard))) * 1000;
      },
    };
    if (length < PREVIEW_FADE_S * 2.5) return handle;
    const segment = (when: number): void => {
      startedAt = when;
      const gain = ctx.createGain();
      gain.connect(this.musicBus);
      gain.gain.setValueAtTime(0, when);
      gain.gain.linearRampToValueAtTime(1, when + PREVIEW_FADE_S);
      gain.gain.setValueAtTime(1, when + length - PREVIEW_FADE_S);
      gain.gain.linearRampToValueAtTime(0, when + length);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(gain);
      src.start(when, from, length);
      this.preview = { source: src, gain };
      const end = when + length;
      const next = (): void => {
        const left = end - ctx.currentTime;
        // Polling instead of one long timer: context time stops while suspended.
        if (left > 0.3) this.previewTimer = setTimeout(next, Math.max(50, (left - 0.25) * 1000));
        else segment(Math.max(ctx.currentTime + 0.02, end));
      };
      this.previewTimer = setTimeout(next, 500);
    };
    segment(ctx.currentTime + 0.02);
    return handle;
  }

  stopPreview(fadeMs = PREVIEW_FADE_S * 1000): void {
    clearTimeout(this.previewTimer);
    this.release(this.preview, fadeMs / 1000);
    this.preview = null;
  }

  private release(voice: Voice | null, fadeS: number): void {
    if (!voice || !this.ctx) return;
    const { source: src, gain } = voice;
    if (this.ctx.state !== 'running') {
      // A ramp would only play once the device returns, as a blip.
      gain.disconnect();
      return;
    }
    const now = this.ctx.currentTime;
    const g = gain.gain;
    if (g.cancelAndHoldAtTime) {
      g.cancelAndHoldAtTime(now);
    } else {
      const v = g.value;
      g.cancelScheduledValues(now);
      g.setValueAtTime(v, now);
    }
    g.linearRampToValueAtTime(0, now + fadeS);
    try {
      src.stop(now + fadeS + 0.01);
    } catch {
      gain.disconnect(); // never started
    }
    src.onended = () => gain.disconnect();
  }
}

function source(ctx: BaseAudioContext, buffer: AudioBuffer): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.start();
  return src;
}

async function toAnalysisRate(buffer: AudioBuffer, channels: 1 | 2): Promise<AudioBuffer> {
  let input = buffer;
  if (buffer.sampleRate > ANALYSIS_RATE * 1.01) {
    // Buffer sources resample without an anti-alias filter, so filter first.
    const pre = new OfflineAudioContext(channels, buffer.length, buffer.sampleRate);
    let node: AudioNode = source(pre, buffer);
    for (const q of [0.54, 1.31]) {
      const lp = pre.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = ANALYSIS_RATE * 0.43;
      lp.Q.value = 20 * Math.log10(q);
      node = node.connect(lp);
    }
    node.connect(pre.destination);
    input = await pre.startRendering();
  }
  const length = Math.max(1, Math.ceil(buffer.duration * ANALYSIS_RATE));
  const off = new OfflineAudioContext(channels, length, ANALYSIS_RATE);
  source(off, input).connect(off.destination);
  return off.startRendering();
}
