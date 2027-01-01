import { FramePacer, SongClock } from '../audio/clock.ts';
import type { AudioEngine } from '../audio/engine.ts';
import { HitSounds } from '../audio/hitsounds.ts';
import type { Take } from '../audio/speed.ts';
import type { Beatmap, Chart, Judgement, PlayMode, PlayResult, Settings } from '../types.ts';
import { loadStageFont } from './atlas.ts';
import { Autoplay } from './autoplay.ts';
import { ChartData } from './chart-data.ts';
import { planCountdown } from './countdown.ts';
import type { Countdown } from './countdown.ts';
import { Fever } from './fever.ts';
import { Health } from './health.ts';
import { LaneInput } from './input.ts';
import { Judge } from './judge.ts';
import type { JudgeSink } from './judge.ts';
import { NO_INSETS } from './layout.ts';
import type { Insets, StageLayout } from './layout.ts';
import { applyLook } from './look.ts';
import type { ArtSource } from './scenery.ts';
import { PLAIN } from './mode.ts';
import type { Section } from './practice.ts';
import { judgeReplay, Recorder, ReplayPlayer } from './replay.ts';
import type { Hits, Replay } from './replay.ts';
import { StageRenderer } from './renderer.ts';
import { veilFor } from './veil.ts';

const LEAD_IN_MS = 1800;
/** Even songs whose first note is late get a moment before the music. */
const MIN_LEAD_MS = 600;
const OUTRO_MS = 1200;
const LONG_OUTRO_MS = 2500;
const END_FADE_MS = 600;
/** Practice: room for a late hit on the last note, and the sound of one pass giving way to the next. */
const PASS_OUTRO_MS = 260;
const PASS_FADE_MS = 200;
const FADE_IN_MS = 300;
/** The highway glides back to where the countdown starts. */
const REWIND_MS = 350;
const FAIL_FADE_MS = 700;
/** The robot's sounds are scheduled this far ahead, so that they are exactly on time. */
const LOOKAHEAD_MS = 120;
/** Losing a shorter combo is not worth a sound. */
const BREAK_SOUND_COMBO = 10;
const METER = 240;
const GAP_EVERY_MS = 300;

export interface GameSessionOptions {
  canvas: HTMLCanvasElement;
  /** Receives the touches; its lower part is split into four lanes. */
  touchTarget: HTMLElement;
  /** Both are required unless `silent`. */
  engine?: AudioEngine;
  buffer?: AudioBuffer;
  chart: Chart;
  beatmap: Beatmap;
  settings: Settings;
  trackId: string;
  /** What was changed; `chart` has the changed notes already. */
  mode?: PlayMode;
  autoplay?: boolean;
  /** Show this run again instead of playing. `chart` and `mode` have to be those of the run. */
  replay?: Replay;
  /** Practice: play from here to there again and again. `chart` has only the notes of this part. */
  section?: Section;
  /** Others play the same song at this moment: nothing stops it, and whoever fails watches the rest. */
  live?: boolean;
  /** Run without audio, from performance.now(). */
  silent?: boolean;
  /** Start over at the end instead of calling onEnd. */
  loop?: boolean;
  reducedMotion: boolean;
  safeArea?: Insets;
  /** Shown on the video wall behind the stage. */
  art?: ArtSource | null;
  /** False hides score, combo and timing bar. Default true. */
  hud?: boolean;
  /** Show a scale model of a stage this many CSS px wide. */
  modelWidth?: number;
  onEnd(result: PlayResult, record: RunRecord): void;
  /** Practice: the section has been played once more, and starts over. */
  onPass?(result: PlayResult): void;
  /** The run is lost: the session has stopped and waits for restart() or playOn(). A live one goes on with this result. */
  onFail?(reason: 'miss' | 'health', result: PlayResult): void;
  /** Things on the screen have moved, for what is shown beside the highway. */
  onLayout?(layout: StageLayout): void;
  /** The session has paused itself (hidden tab, lost focus, audio interrupted). */
  onPauseRequest(): void;
}

/** What is left of a run besides its result. */
export interface RunRecord {
  /** The score after each judgement; the first entry is 0. */
  scores: Uint32Array<ArrayBuffer>;
  /** Null when nobody played, or when it was too much to write down. */
  replay: Replay | null;
}

export interface SessionStats {
  fps: number;
  /** Longest time between two frames among the last 240. */
  worstFrameMs: number;
  /** Script time per frame, mean and maximum of the last 240. */
  cpuMs: number;
  cpuWorstMs: number;
  /** Noise of the raw audio clock, and what the filtered clock still has to correct. */
  clockJitterMs: number;
  clockErrorMs: number;
  songMs: number;
  result: PlayResult;
}

type Phase = 'idle' | 'playing' | 'paused' | 'ended' | 'destroyed';

export class GameSession implements JudgeSink {
  private phase: Phase = 'idle';
  private readonly options: GameSessionOptions;
  private settings: Settings;
  private readonly mode: PlayMode;
  /**
   * Song time that passes in real time. Everything the player feels (windows, offsets, how long a
   * note is on its way, pauses) is real time and is multiplied by this to get song time.
   */
  private rate: number;
  private take: Take | null = null;
  private readonly data: ChartData;
  private readonly judge: Judge;
  private readonly renderer: StageRenderer;
  /** Plays instead of the player. */
  private readonly robot: Autoplay | ReplayPlayer | null;
  /** What the robot is going to hit. */
  private readonly hits: Hits;
  private readonly recorder: Recorder | null;
  private readonly input: LaneInput | null = null;
  private readonly sounds: HitSounds | null = null;
  private readonly engine: AudioEngine | null = null;
  private readonly clock: SongClock;
  private readonly pacer = new FramePacer();
  private unsubscribe: (() => void) | null = null;

  private raf = 0;
  /** Song time of the current frame, and the furthest one reached. */
  private song = 0;
  private frontier = 0;
  private fadeFrom = -Infinity;
  private countdown: Countdown | null = null;
  private rewindUntil = 0;
  private soundNext = 0;
  private readonly fever = new Fever();
  private readonly scores: Uint32Array<ArrayBuffer>;
  /** The same of the best run, to race against. */
  private ghost: Uint32Array | null = null;
  private gapAt = 0;
  private endAt = 0;
  private fading = false;
  /** One miss ends the run. */
  private fragile = false;
  private health: Health | null = null;
  private lost = false;
  /** Lost in a live session: the song goes on, but nothing counts any more. */
  private out = false;
  /** Live: when song time 0 is heard, on the timeline of performance.now(). */
  private startAt = 0;
  /** The speed was changed during a pause. */
  private startOver = false;
  private stoppedAt = 0;

  private lastFrame = 0;
  private readonly frameTimes = new Float32Array(METER);
  private readonly cpuTimes = new Float32Array(METER);
  private meterHead = 0;
  private meterCount = 0;

  constructor(options: GameSessionOptions) {
    const { canvas, touchTarget, chart, beatmap, settings } = options;
    this.options = options;
    this.settings = { ...settings };
    this.mode = options.mode ?? PLAIN;
    this.rate = this.mode.rate;
    this.data = new ChartData(chart);
    this.scores = new Uint32Array(this.data.units + 1);
    this.judge = new Judge(this.data, this, this.rate);
    const { replay } = options;
    this.robot = replay ? new ReplayPlayer(replay, this.judge) : options.autoplay ? new Autoplay(this.data, this.judge, this.rate) : null;
    this.hits = replay ? judgeReplay(chart, replay).hits : { times: this.data.times, lanes: this.data.lanes, kinds: new Uint8Array(this.data.count) };
    this.recorder = this.robot || options.section ? null : new Recorder(this.judge, this.data.units);
    this.renderer = new StageRenderer(
      canvas, this.data, beatmap.beats, beatmap.downbeat, settings.scroll, settings.colors, options.safeArea, settings.view, settings.background,
    );
    applyLook(this.renderer, this.settings, this.redraw, options.section !== undefined);
    if (options.modelWidth) this.renderer.setModel(options.modelWidth);
    this.renderer.setScene(options.art ?? null, beatmap.energy, beatmap.durationMs);
    this.renderer.hud = options.hud ?? true;
    this.renderer.reducedMotion = options.reducedMotion;
    this.renderer.approachMs = settings.approachMs * this.rate;
    this.renderer.veil = veilFor(this.mode.mods);
    this.renderer.onLayout = this.onLayout;
    this.renderer.onContextLost = () => {
      if (!this.robot && !options.live) this.interrupt();
    };

    this.endAt = this.findEnd();

    if (options.silent) {
      this.clock = new SongClock();
    } else {
      const { engine, buffer } = options;
      if (!engine || !buffer) throw new Error('GameSession needs an engine and a buffer unless it is silent.');
      this.engine = engine;
      this.clock = engine.clock;
      engine.setEffectsVolume(settings.hitVolume);
      this.sounds = new HitSounds(engine, settings.hitSound);
      this.unsubscribe = engine.onStateChange((running) => {
        if (options.live) void this.catchUp(running);
        else if (!running) this.interrupt();
      });
    }
    if (!this.robot) {
      // Before LaneInput: pausing first keeps its release-on-blur from dropping holds.
      if (!options.live) {
        window.addEventListener('blur', this.interrupt);
        document.addEventListener('visibilitychange', this.onVisibility);
      }
      this.input = new LaneInput({
        keys: settings.keys,
        touchTarget,
        press: (lane, at) => this.press(lane, at),
        release: (lane, at) => this.release(lane, at),
      });
    }
    this.onLayout();
  }

  // -------------------------------------------------------------- controls

  /**
   * Resolves when the song is running. Call from a user gesture the first time.
   * `take` is a copy of the song made for the speed in `mode`. `startsAt` is for a live session: when the music starts.
   */
  async start(take?: Take, startsAt?: Promise<number>): Promise<void> {
    if (this.phase !== 'idle') return;
    this.take = take ?? null;
    await Promise.all([loadStageFont(), this.engine?.unlock()]);
    if (this.options.live) {
      await this.engine?.settleClock();
      this.startAt = (await startsAt) ?? performance.now() + LEAD_IN_MS;
    }
    if (this.phase !== 'idle') return;
    this.renderer.refreshAtlas();
    this.begin(true);
  }

  restart(): void {
    if (this.phase === 'destroyed' || this.phase === 'idle') return;
    void this.engine?.unlock();
    this.begin(false);
  }

  pause(): void {
    if (this.phase === 'playing') this.halt();
  }

  /** After failing: carry on from here, and never fail again in this run. */
  playOn(): void {
    this.fragile = false;
    this.health = null;
    this.resume();
  }

  private halt(fadeMs?: number): void {
    this.phase = 'paused';
    this.engine?.pause(fadeMs);
    this.stoppedAt = performance.now();
    // The robot's hands stay on the keys.
    if (!this.robot) {
      const t = this.judgeTime(this.frontier);
      this.recorder?.suspend(t);
      this.judge.suspend(t);
    }
    if (this.input) {
      this.input.releaseAll();
      this.input.enabled = false;
    }
  }

  resume(): void {
    if (this.phase !== 'paused') return;
    if (this.startOver) return this.begin(false);
    this.countdown = planCountdown(this.frontier, this.options.beatmap.beats, this.rate);
    this.play(this.countdown.from, REWIND_MS, 250);
    this.rewindUntil = performance.now() + REWIND_MS;
    this.renderer.seek();
    this.soundNext = this.firstPending();
    this.fading = false;
    this.phase = 'playing';
    if (this.input) this.input.enabled = true;
    this.run();
  }

  destroy(): void {
    if (this.phase === 'destroyed') return;
    this.phase = 'destroyed';
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    window.removeEventListener('blur', this.interrupt);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.unsubscribe?.();
    this.input?.destroy();
    this.engine?.stop(150);
    this.sounds?.destroy();
    this.renderer.destroy();
  }

  /** For artwork that arrives after the song has started. */
  setArt(art: ArtSource): void {
    if (this.phase !== 'destroyed') this.renderer.setScene(art, this.options.beatmap.energy, this.options.beatmap.durationMs);
  }

  /** Practice: start the section over at another speed. */
  setSpeed(rate: number, take: Take): void {
    if (this.phase === 'destroyed') return;
    this.take = take;
    this.rate = rate;
    this.judge.rate = rate;
    this.renderer.approachMs = this.settings.approachMs * rate;
    this.endAt = this.findEnd();
    if (this.phase === 'playing') this.begin(false);
    else this.startOver = true;
  }

  /** The scores of the best run; they may arrive when the song is already running. */
  setGhost(scores: Uint32Array | null): void {
    this.ghost = scores?.length === this.scores.length ? scores : null;
  }

  updateSettings(patch: Partial<Settings>): void {
    if (this.phase === 'destroyed') return;
    this.settings = { ...this.settings, ...patch };
    const s = this.settings;
    if (patch.keys) this.input?.setKeys(s.keys);
    if (patch.reducedMotion !== undefined) {
      this.renderer.reducedMotion = s.reducedMotion ?? matchMedia('(prefers-reduced-motion: reduce)').matches;
    }
    this.engine?.setMusicVolume(s.musicVolume);
    this.engine?.setEffectsVolume(s.hitVolume);
    void this.sounds?.setPack(s.hitSound);
    this.renderer.approachMs = s.approachMs * this.rate;
    this.renderer.seek();
    this.renderer.setScroll(s.scroll);
    this.renderer.setView(s.view);
    applyLook(this.renderer, s, this.redraw, this.options.section !== undefined);
    this.redraw();
  }

  /** For when the insets change, e.g. on rotation. */
  setSafeArea(insets: Insets = NO_INSETS): void {
    if (this.phase !== 'destroyed') this.renderer.setSafeArea(insets);
  }

  /** For a window that gets no frames because nobody can see it: a live song must come to its end all the same. */
  keepUp(): void {
    const now = performance.now();
    if (this.phase === 'playing' && now - this.lastFrame > 400) this.step(now, 0);
  }

  get score(): number {
    return this.judge.score;
  }

  /** 0 for whoever is out. */
  get combo(): number {
    return this.out ? 0 : this.judge.combo;
  }

  /** Live: go to the end at once, when nobody plays any more. */
  endNow(): void {
    if (this.phase === 'playing') this.finish();
  }

  stats(): SessionStats {
    let sum = 0;
    let worst = 0;
    let cpu = 0;
    let cpuWorst = 0;
    const n = this.meterCount;
    for (let i = 0; i < n; i++) {
      sum += this.frameTimes[i];
      worst = Math.max(worst, this.frameTimes[i]);
      cpu += this.cpuTimes[i];
      cpuWorst = Math.max(cpuWorst, this.cpuTimes[i]);
    }
    return {
      fps: sum > 0 ? (1000 * n) / sum : 0,
      worstFrameMs: worst,
      cpuMs: n ? cpu / n : 0,
      cpuWorstMs: cpuWorst,
      clockJitterMs: this.clock.jitterMs,
      clockErrorMs: this.clock.errorMs,
      songMs: this.song,
      result: this.result(),
    };
  }

  // ----------------------------------------------------------- judge events

  onJudge(judgement: Judgement, lane: number, error: number, tail: boolean): void {
    this.scores[this.judge.judged] = this.judge.score;
    if (judgement === 4 && this.fragile) this.lost = true;
    if (this.health) {
      this.health.judged(judgement);
      if (this.health.value === 0) this.lost = true;
    }
    this.renderer.judged(judgement, lane, error, tail, performance.now());
    if (!this.sounds || judgement === 4) return;
    if (tail) this.sounds.tail(lane);
    else if (!this.robot) this.sounds.hit(lane, judgement);
  }

  onComboBreak(combo: number): void {
    if (combo >= BREAK_SOUND_COMBO) this.sounds?.comboBreak();
  }

  // ----------------------------------------------------------------- frame

  private readonly tick = (timestamp: number): void => {
    this.raf = requestAnimationFrame(this.tick);
    const started = performance.now();
    const now = this.pacer.next(timestamp);
    const gap = timestamp - this.lastFrame;
    this.lastFrame = timestamp;

    if (this.phase === 'playing') this.step(now, gap);
    if (this.phase === 'destroyed') return; // onEnd may have torn us down
    this.draw(now);
    // Effects have faded: nothing moves until the player is back.
    if (this.phase !== 'playing' && started - this.stoppedAt > 700) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }

    this.frameTimes[this.meterHead] = gap;
    this.cpuTimes[this.meterHead] = performance.now() - started;
    this.meterHead = (this.meterHead + 1) % METER;
    if (this.meterCount < METER) this.meterCount++;
  };

  private step(now: number, gap: number): void {
    if (this.engine) this.engine.sampleClock();
    // A hidden tab gets no frames; without audio, time should stand still meanwhile.
    else if (gap > 250) this.clock.start(this.song, now, this.rate);
    const song = this.clock.frame(now);
    this.song = song;
    const t = this.judgeTime(song);
    if (this.robot) {
      this.robot.step(t);
      if (this.sounds) this.scheduleSounds(song);
      for (let lane = 0; lane < 4; lane++) {
        if (this.robot.down[lane]) this.renderer.press(lane);
        else this.renderer.release(lane, now);
      }
    }
    if (!this.out) this.judge.advance(t);
    this.fever.step(this.settings.fever && this.renderer.hud && !this.out ? this.judge.combo : 0, gap > 0 ? gap : 0);
    if (song >= this.frontier) {
      this.frontier = song;
      this.countdown = null;
    }
    if (this.lost) {
      this.lost = false;
      const reason = this.fragile ? 'miss' : 'health';
      if (this.options.live) this.drop();
      else this.halt(FAIL_FADE_MS);
      this.options.onFail?.(reason, this.result());
      return;
    }
    if (this.engine && !this.fading && !this.options.section && song >= this.endAt - END_FADE_MS * this.rate) {
      this.fading = true;
      this.engine.stop(END_FADE_MS);
    }
    if (song >= this.endAt) this.finish();
  }

  private draw(now: number): void {
    const r = this.renderer;
    const { song, countdown } = this;
    r.score = this.judge.score;
    r.accuracy = this.judge.accuracy;
    r.combo = this.combo;
    r.fever = this.fever.level * (r.reducedMotion ? 0.5 : 1);
    r.racing = this.ghost !== null && this.settings.ghost;
    // Slow enough to be read.
    if (r.racing && (now - this.gapAt > GAP_EVERY_MS || now < this.gapAt)) {
      this.gapAt = now;
      r.gap = this.judge.score - this.ghost![this.judge.judged];
    }
    r.health = this.health ? this.health.value : -1;
    const start = this.options.section?.fromMs ?? 0;
    r.songProgress = Math.min(1, Math.max(0, (song - start) / (this.endAt - start)));

    let shown = song;
    r.countdown = 0;
    if (countdown) {
      const left = (this.rewindUntil - now) / REWIND_MS;
      if (left > 0 && !r.reducedMotion) {
        const k = 1 - Math.min(1, left);
        const ease = k < 0.5 ? 4 * k * k * k : 1 - (2 - 2 * k) ** 3 / 2;
        shown = this.frontier + (song - this.frontier) * ease;
      }
      const beat = (song - countdown.from) / countdown.step;
      if (beat >= 0 && beat < 3) {
        r.countdown = 3 - Math.floor(beat);
        r.countPhase = beat % 1;
      }
    }
    if (song < 0 && this.options.live) {
      const left = -song / (1000 * this.rate);
      if (left < 3) {
        r.countdown = Math.ceil(left);
        r.countPhase = 1 - (left % 1);
      }
    }
    const fadeIn = (now - this.fadeFrom) / FADE_IN_MS;
    const fadeOut = this.options.section ? 1 : (this.endAt - song) / (FADE_IN_MS * this.rate);
    r.fade = Math.min(1, Math.max(0, fadeIn), Math.max(0, fadeOut));
    // What the player hears is `audioOffset` late, so the picture follows it too.
    r.render(now, shown - (this.settings.audioOffsetMs + this.settings.visualOffsetMs) * this.rate);
  }

  // ------------------------------------------------------------- internals

  private begin(fade: boolean): void {
    this.judge.reset();
    this.robot?.reset();
    this.recorder?.reset();
    this.renderer.reset();
    this.soundNext = 0;
    this.countdown = null;
    this.fading = false;
    const serious = !this.robot && !this.options.section;
    this.fragile = serious && this.mode.mods.includes('suddendeath');
    this.health = serious && this.settings.health ? new Health() : null;
    this.lost = false;
    this.startOver = false;
    this.fadeFrom = fade ? performance.now() : -Infinity;
    const { section, beatmap } = this.options;
    if (section) {
      this.countdown = planCountdown(section.fromMs, beatmap.beats, this.rate);
      this.song = this.countdown.from - REWIND_MS * this.rate;
      this.frontier = section.fromMs;
      this.rewindUntil = performance.now() + REWIND_MS;
      this.play(this.countdown.from, REWIND_MS, 250);
    } else if (this.options.live) {
      this.song = (performance.now() - this.startAt) * this.rate;
      this.frontier = this.song;
      this.play(0, 0, 0);
    } else {
      const first = this.data.count ? this.data.times[0] : 0;
      const lead = Math.max(MIN_LEAD_MS, Math.max(LEAD_IN_MS, this.settings.approachMs + MIN_LEAD_MS) - first / this.rate);
      this.song = -lead * this.rate;
      this.frontier = this.song;
      this.play(0, lead, 0);
    }
    if (this.input) {
      this.input.releaseAll();
      this.input.enabled = true;
    }
    this.phase = 'playing';
    this.run();
  }

  /** Music is heard from song time `at`, after `lead` real ms. */
  private play(at: number, lead: number, fadeInMs: number): void {
    if (this.engine) {
      void this.engine.unlock();
      this.engine.play(this.take ?? this.options.buffer!, {
        atMs: at, leadInMs: lead, heardAt: this.options.live ? this.startAt : undefined, volume: this.settings.musicVolume, fadeInMs, rate: this.rate,
      });
    } else {
      this.clock.lock();
      this.clock.start(at - lead * this.rate, performance.now(), this.rate);
    }
  }

  private run(): void {
    if (this.raf) return;
    this.pacer.reset();
    this.lastFrame = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  private readonly redraw = (): void => {
    // A running loop draws anyway, but a resize clears the canvas right now.
    if (this.phase !== 'idle' && this.phase !== 'destroyed') this.draw(performance.now());
  };

  /** Live: out of the game, but not out of the song. */
  private drop(): void {
    this.input!.enabled = false;
    // Long notes that were held end here.
    this.input!.releaseAll();
    this.out = true;
    this.lost = false;
  }

  /** Live: after the sound was interrupted, it comes back where the song is by then. */
  private async catchUp(running: boolean): Promise<void> {
    if (this.phase !== 'playing') return;
    if (!running) return void this.engine!.unlock();
    await this.engine!.settleClock();
    if (this.phase === 'playing') this.play(0, 0, 0);
  }

  private finish(): void {
    this.robot?.step(Infinity);
    if (!this.out) this.judge.advance(Infinity);
    if (this.options.section) {
      this.options.onPass?.(this.result());
      this.engine?.stop(PASS_FADE_MS);
      this.begin(false);
      return;
    }
    if (this.options.loop) {
      this.begin(true);
      return;
    }
    this.phase = 'ended';
    this.stoppedAt = performance.now();
    if (this.input) this.input.enabled = false;
    const result = this.result();
    this.options.onEnd(result, { scores: this.scores, replay: this.recorded(result) });
  }

  private findEnd(): number {
    const { section, buffer, beatmap } = this.options;
    const last = this.data.lastEnd;
    if (section?.toMs) return Math.max(section.toMs, last + PASS_OUTRO_MS * this.rate);
    const songEnd = buffer ? buffer.duration * 1000 : beatmap.durationMs;
    return Math.max(last + OUTRO_MS * this.rate, Math.min(songEnd, last + LONG_OUTRO_MS * this.rate));
  }

  private result(): PlayResult {
    return this.judge.result(this.options.trackId, this.options.chart.difficulty);
  }

  private recorded(result: PlayResult): Replay | null {
    const { audioOffsetMs, visualOffsetMs } = this.settings;
    const { chart, beatmap } = this.options;
    return this.recorder?.finish(chart, result, { beatmapVersion: beatmap.version, mode: this.mode, audioOffsetMs, visualOffsetMs }) ?? null;
  }

  private press(lane: number, at: number): void {
    this.renderer.press(lane);
    if (this.phase !== 'playing' || this.out) return;
    const t = this.judgeTime(this.clock.at(at));
    this.recorder?.press(lane, t);
    this.judge.press(lane, t);
  }

  private release(lane: number, at: number): void {
    this.renderer.release(lane, at);
    if (this.phase !== 'playing' || this.out) return;
    const t = this.judgeTime(this.clock.at(at));
    this.recorder?.release(lane, t);
    this.judge.release(lane, t);
  }

  /** What the player hears at `song` is late by the offset, and so are their hits. */
  private judgeTime(song: number): number {
    return song - this.settings.audioOffsetMs * this.rate;
  }

  private scheduleSounds(song: number): void {
    const { times, lanes, kinds } = this.hits;
    while (this.soundNext < times.length && times[this.soundNext] <= song + LOOKAHEAD_MS * this.rate) {
      const i = this.soundNext++;
      if (times[i] > song - 60 * this.rate) this.sounds!.hit(lanes[i], kinds[i] as Judgement, this.engine!.contextTimeFor(times[i]));
    }
  }

  private firstPending(): number {
    const { times } = this.hits;
    let i = 0;
    while (i < times.length && times[i] <= this.frontier) i++;
    return i;
  }

  private readonly interrupt = (): void => {
    if (this.phase !== 'playing') return;
    this.pause();
    this.options.onPauseRequest();
  };

  private readonly onVisibility = (): void => {
    if (document.hidden) this.interrupt();
  };

  private readonly onLayout = (): void => {
    if (this.input) {
      const { left, top, width, height } = this.options.touchTarget.getBoundingClientRect();
      const { layout } = this.renderer;
      const stage = this.options.canvas.getBoundingClientRect().left + layout.left / layout.scale;
      this.input.setBounds(left, top, width, height, stage, layout.lane / layout.scale);
    }
    this.options.onLayout?.(this.renderer.layout);
    this.redraw();
  };
}
