import type { BackgroundId, EffectId, Judgement, SkinId, StageColors, StageShape } from '../types.ts';
import { GlyphAtlas, Glyph } from './atlas.ts';
import { NoteState } from './chart-data.ts';
import type { ChartData } from './chart-data.ts';
import { HIT_WINDOW, RANKS, WINDOWS } from './judge.ts';
import { SCENES } from './backdrops.ts';
import { AGE, BURST_POWER, BURSTS, EFFECT, life, POWER, TIME } from './effects.ts';
import type { Effect, EffectStage } from './effects.ts';
import { drawFeverEdges, drawGap, drawHealth } from './hud.ts';
import { layoutStage, NO_INSETS } from './layout.ts';
import { DEFAULT_SHAPE, sameShape } from '../store/layout.ts';
import { PaceGuard } from './pace.ts';
import type { Insets, StageLayout, View } from './layout.ts';
import { C, COLORS, fillColors } from './palette.ts';
import { Scenery, sceneSources } from './scenery.ts';
import type { ArtSource } from './scenery.ts';
import { buildProgram, compileAhead, FLOATS, FRAGMENT, Kind, Space, VERTEX } from './shaders.ts';
import { SKIN_SHAPES } from './skins.ts';
import type { Veil } from './veil.ts';

/** How much of the page behind is covered by the highway. */
const HIGHWAY_ALPHA = 0.97;
const SEPARATOR_ALPHA = 0.06;
const MAX_DPR = 2.5;
const CAPACITY = 4000;
const BUFFERS = 3;
const BEAM_MS = 120;
const POP_MS = 110;
const BURST_MS = 340;
const WORD_MS = 620;
const TICKS = 32;
const TICK_MS = 3500;
const SPARKS = [16, 9, 4, 0, 0];
/** Directions of the sparks, up and outwards; a fixed table instead of random numbers. */
const SPARK_X = [-0.92, 0.88, -0.5, 0.56, -0.16, 0.22, 0.74, -0.7, -0.34, 0.4, 1.1, -1.15, 0.05, -0.62, 0.95, -0.08];
const SPARK_Y = [0.42, 0.5, 0.86, 0.8, 1, 0.94, 0.3, 0.66, 1.25, 1.12, 0.6, 0.52, 1.4, 1.05, 0.84, 0.72];
/** Sparks that keep flying while a hold is held. */
const HOLD_SPARKS = 7;
const contextOf = (canvas: HTMLCanvasElement): WebGL2RenderingContext | null =>
  canvas.getContext('webgl2', {
    alpha: true,
    antialias: false,
    desynchronized: true,
    powerPreference: 'high-performance',
    premultipliedAlpha: true,
    depth: false,
    stencil: false,
  });

interface Program {
  program: WebGLProgram;
  view: WebGLUniformLocation;
  cam: WebGLUniformLocation;
  fade: WebGLUniformLocation;
  arrays: WebGLVertexArrayObject[];
  buffers: WebGLBuffer[];
  texture: WebGLTexture;
  picture: WebGLTexture;
}

/**
 * Draws the concert, then everything that belongs to the game in one instanced
 * draw call. Drawing code writes straight into the instance array and passes only integers between functions,
 * because boxed doubles would be garbage.
 */
export class StageRenderer implements EffectStage {
  // What to show; written by the session, read by render().
  score = 0;
  accuracy = 1;
  combo = 0;
  /** 0 to 1. */
  songProgress = 0;
  /** 0 = none, otherwise the number to show before play continues. */
  countdown = 0;
  /** 0 to 1 within the current countdown number. */
  countPhase = 0;
  fade = 1;
  approachMs = 600;
  hud = true;
  reducedMotion = false;
  /** Points ahead of the best run, or behind it. */
  racing = false;
  gap = 0;
  /** 0 to 1: how much a long combo lights up the stage. */
  fever = 0;
  /** 0 to 1; below 0 = there is no health bar. */
  health = -1;
  /** Hidden and Sudden; null = notes are seen all the way. */
  veil: Veil | null = null;
  layout: StageLayout;
  onLayout: (() => void) | null = null;
  onContextLost: (() => void) | null = null;

  private readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  readonly atlas = new GlyphAtlas();
  private readonly data: ChartData;
  private readonly beats: Float64Array;
  private readonly downbeat: number;
  private readonly colors = new Float32Array(3 * COLORS);
  private safe: Insets;
  private scroll: 'down' | 'up';
  private view: View;
  private stageShape: StageShape = DEFAULT_SHAPE;
  private scenery: Scenery | null = null;
  private art: ArtSource | null = null;
  private light = 0.7;
  private skin: SkinId = 'circle';
  private shape = SKIN_SHAPES.circle;
  /** The player's own picture on the notes, and whether it takes the color of the lane. */
  private picture: HTMLCanvasElement | null = null;
  private tint = true;
  private effect: EffectId = 'sparks';
  /** Null for the sparks, which are drawn here, and for none. */
  private drawn: Effect | null = null;
  private background: BackgroundId = 'concert';
  /** The player's own picture behind the stage, and how much it is darkened. */
  private backdrop: HTMLCanvasElement | null = null;
  private dim = 0.5;
  /** Draw as if the canvas were this many CSS px wide; 0 = as wide as it is. */
  private modelWidth = 0;
  private energy: ArrayLike<number> = [];
  private energyMs = 1;
  private shownEnergy = 0.5;
  /** Shared, so that what was learned about the device is kept between songs. */
  private static readonly pace = new PaceGuard();
  private program: Program | null = null;
  /** The one whose texture has the text. */
  private written: Program | null = null;
  private frame = 0;
  readonly buf = new Float32Array(CAPACITY * FLOATS);
  private n = 0;

  // Window of notes and beats that can be on screen.
  private firstNote = 0;
  private firstBeat = 0;
  private beatNow = 0;

  private readonly laneDown = new Uint8Array(4);
  private readonly laneUpAt = new Float64Array(4).fill(-1e9);
  private readonly burstAt = new Float64Array(BURSTS).fill(-1e9);
  readonly burstLane = new Uint8Array(BURSTS);
  readonly burstKind = new Uint8Array(BURSTS);
  private burstHead = 0;
  private readonly tickAt = new Float64Array(TICKS).fill(-1e9);
  private readonly tickError = new Float32Array(TICKS);
  private tickHead = 0;
  private popAt = -1e9;
  private wordAt = -1e9;
  private word: Judgement = 0;
  /** -1 early, 1 late, 0 not shown. */
  private side = 0;
  private shownScore = 0;
  private shownHealth = 1;
  private lastNow = 0;

  private readonly observer: ResizeObserver;
  private boxWidth = 0;
  private boxHeight = 0;

  constructor(
    canvas: HTMLCanvasElement,
    data: ChartData,
    beats: readonly number[],
    downbeat: number,
    scroll: 'down' | 'up',
    colors: StageColors,
    safe: Insets = NO_INSETS,
    view: View = 'stage',
    background: BackgroundId = 'concert',
  ) {
    const gl = contextOf(canvas);
    if (!gl) throw new Error('This browser has no WebGL 2, which the stage needs.');
    this.canvas = canvas;
    this.gl = gl;
    this.data = data;
    this.beats = Float64Array.from(beats);
    this.downbeat = downbeat;
    this.scroll = scroll;
    this.safe = safe;
    this.view = view;
    this.background = background;
    this.setColors(colors);
    canvas.style.display = 'block';
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    this.layout = layoutStage(1, 1, 1, scroll, safe, view);
    if (!gl.isContextLost()) this.program = this.createProgram();
    const rect = canvas.getBoundingClientRect();
    this.resize(rect.width * devicePixelRatio, rect.height * devicePixelRatio);
    this.observer = new ResizeObserver(this.onResize);
    try {
      this.observer.observe(canvas, { box: 'device-pixel-content-box' });
    } catch {
      this.observer.observe(canvas);
    }
  }

  /** Optional, and before the constructor: with it the page stays responsive while the stage is being built. */
  static async prepare(canvas: HTMLCanvasElement, background: BackgroundId): Promise<void> {
    const gl = contextOf(canvas);
    if (gl) await compileAhead(gl, [[VERTEX, FRAGMENT], ...sceneSources(SCENES[background === 'image' ? 'plain' : background])]);
  }

  destroy(): void {
    this.observer.disconnect();
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    this.dropProgram();
  }

  /** Redraw the text, e.g. once the web font has arrived. */
  refreshAtlas(): void {
    if (this.layout.width < 2 || this.layout.height < 2) return;
    const changed = this.atlas.draw(this.layout);
    if (!this.program || (!changed && this.program === this.written)) return;
    this.written = this.program;
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.program.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.atlas.canvas);
  }

  setScroll(scroll: 'down' | 'up'): void {
    if (scroll === this.scroll) return;
    this.scroll = scroll;
    this.relayout();
  }

  setView(view: View): void {
    if (view === this.view) return;
    this.view = view;
    this.seek();
    this.relayout();
  }

  setShape(shape: StageShape): void {
    if (sameShape(shape, this.stageShape)) return;
    this.stageShape = shape;
    this.relayout();
  }

  setColors(colors: StageColors): void {
    fillColors(this.colors, colors);
    this.scenery?.setColors(this.colors);
  }

  setBackground(background: BackgroundId, dim: number): void {
    this.dim = dim;
    if (this.scenery) this.scenery.dim = dim;
    if (background === this.background) return;
    this.background = background;
    this.buildScenery();
  }

  /** For the `image` background. */
  setBackdrop(picture: HTMLCanvasElement | null): void {
    if (picture === this.backdrop) return;
    this.backdrop = picture;
    if (this.background === 'image') this.buildScenery();
  }

  setSkin(skin: SkinId, tint: boolean): void {
    this.skin = skin;
    this.shape = SKIN_SHAPES[skin];
    this.tint = tint;
  }

  setEffect(effect: EffectId): void {
    this.effect = effect;
    this.drawn = effect === 'sparks' || effect === 'none' ? null : EFFECT[effect];
  }

  /** For the `image` skin. Until there is one, its notes are plain circles. */
  setPicture(picture: HTMLCanvasElement | null): void {
    if (picture === this.picture) return;
    this.picture = picture;
    this.uploadPicture();
  }

  /** Makes this stage a scale model of one `width` CSS px wide. */
  setModel(width: number): void {
    this.modelWidth = width;
    this.relayout();
  }

  /** What is on the video wall, and how loud the song is over time (0 to 1). */
  setScene(art: ArtSource | null, energy: ArrayLike<number>, durationMs: number): void {
    this.art = art;
    this.energy = energy;
    this.energyMs = durationMs / Math.max(1, energy.length);
    if (this.background !== 'image') this.scenery?.setArt(art);
  }

  /** 0 = lights out, 1 = full. */
  setLight(light: number): void {
    this.light = light;
    if (this.scenery) this.scenery.light = light;
  }

  setSafeArea(safe: Insets): void {
    this.safe = safe;
    this.relayout();
  }

  /** Forget effects and start from `t`. */
  reset(): void {
    this.seek();
    StageRenderer.pace.settle();
    this.laneDown.fill(0);
    this.laneUpAt.fill(-1e9);
    this.burstAt.fill(-1e9);
    this.tickAt.fill(-1e9);
    this.popAt = -1e9;
    this.wordAt = -1e9;
    this.shownScore = 0;
    this.shownHealth = 1;
    this.countdown = 0;
  }

  /** Time went backwards: widen the window again. */
  seek(): void {
    this.firstNote = 0;
    this.firstBeat = 0;
    this.beatNow = 0;
  }

  press(lane: number): void {
    this.laneDown[lane] = 1;
  }

  release(lane: number, now: number): void {
    if (this.laneDown[lane]) this.laneUpAt[lane] = now;
    this.laneDown[lane] = 0;
  }

  judged(judgement: Judgement, lane: number, error: number, tail: boolean, now: number): void {
    this.word = judgement;
    this.wordAt = now;
    this.side = judgement === 0 || judgement === 4 ? 0 : error < 0 ? -1 : 1;
    if (judgement === 4) return;
    this.popAt = now;
    this.burstAt[this.burstHead] = now;
    this.burstLane[this.burstHead] = lane;
    this.burstKind[this.burstHead] = judgement;
    this.burstHead = (this.burstHead + 1) % BURSTS;
    if (tail) return;
    this.tickAt[this.tickHead] = now;
    this.tickError[this.tickHead] = error;
    this.tickHead = (this.tickHead + 1) % TICKS;
  }

  /**
   * `now`: even wall time for effects. An input event can be a little newer than
   * the frame that shows it, hence the clamped ages below.
   * `t`: song time for notes.
   */
  render(now: number, t: number): void {
    const p = this.program;
    if (!p || this.layout.width < 2 || this.layout.height < 2) return;
    if (!this.modelWidth && StageRenderer.pace.frame(now - this.lastNow)) this.relayout();
    const beat = this.beatAt(t);
    const pulse = this.reducedMotion ? 0.4 : (1 - (beat - Math.floor(beat))) ** 3;
    this.n = 0;
    this.drawHighway(t, pulse);
    const counting = this.countdown > 0;
    // The combo lies under the notes, so it never hides one.
    if (this.hud && !counting) this.drawCombo(now);
    this.drawLanes(now);
    this.drawNotes(t, now);
    this.drawBursts(now);
    if (counting) this.drawCountdown();
    if (this.hud) {
      this.drawErrorBar(now);
      this.drawScore(now);
      if (this.racing && !counting) drawGap(this, this.layout, this.gap);
      if (this.health >= 0) {
        this.shownHealth += (this.health - this.shownHealth) * (this.reducedMotion ? 1 : Math.min(1, Math.max(0, now - this.lastNow) / 90));
        drawHealth(this, this.layout, Math.round(this.shownHealth * 1000), Math.round(pulse * 1000));
      }
    }
    this.lastNow = now;

    const { gl, layout: l } = this;
    this.frame = (this.frame + 1) % BUFFERS;
    if (this.scenery) {
      const at = Math.min(this.energy.length - 1, Math.max(0, Math.floor(t / this.energyMs)));
      const energy = this.energy.length ? this.energy[at] : 0.5;
      this.shownEnergy += (energy - this.shownEnergy) * 0.03;
      const still = this.reducedMotion;
      this.scenery.fever = this.fever;
      this.scenery.draw(still ? 0 : (now / 1000) % 3600, still ? 0.99 : beat + 64, this.shownEnergy, l.width, l.height);
    } else gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(p.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, p.texture);
    gl.uniform1f(p.fade, this.fade);
    gl.bindVertexArray(p.arrays[this.frame]);
    gl.bindBuffer(gl.ARRAY_BUFFER, p.buffers[this.frame]);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.buf, 0, this.n * FLOATS);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.n);
  }

  /** Beats since the first one, with a fraction; continuous, also before and after the song. */
  private beatAt(t: number): number {
    const { beats } = this;
    const last = beats.length - 1;
    if (last < 1) return t / 500;
    let i = this.beatNow;
    while (i < last - 1 && beats[i + 1] <= t) i++;
    this.beatNow = i;
    return i + (t - beats[i]) / (beats[i + 1] - beats[i]);
  }

  // ---------------------------------------------------------------- pieces

  /** Reserves an instance with plain defaults and returns its offset. */
  quad(color: number, space = 0): number {
    if (this.n < CAPACITY) this.n++;
    const o = (this.n - 1) * FLOATS;
    const b = this.buf;
    const c = color * 3;
    b[o + 4] = 0;
    b[o + 5] = 0;
    b[o + 6] = 0;
    b[o + 7] = 0;
    b[o + 8] = this.colors[c];
    b[o + 9] = this.colors[c + 1];
    b[o + 10] = this.colors[c + 2];
    b[o + 11] = 1;
    b[o + 12] = 1;
    b[o + 13] = 1;
    b[o + 14] = 0;
    b[o + 15] = 0;
    b[o + 16] = space;
    b[o + 17] = 0;
    b[o + 18] = 0;
    b[o + 19] = Kind.Box;
    return o;
  }

  /** Reserves a glyph instance; the caller sets position, size and alpha. */
  glyph(slot: number, color: number): number {
    const o = this.quad(color);
    const b = this.buf;
    const uv = this.atlas.uv;
    const u = slot * 4;
    b[o + 2] = this.atlas.w[slot];
    b[o + 3] = this.atlas.h[slot];
    b[o + 4] = -1;
    b[o + 12] = uv[u];
    b[o + 13] = uv[u + 1];
    b[o + 14] = uv[u + 2];
    b[o + 15] = uv[u + 3];
    return o;
  }

  private drawHighway(t: number, pulse: number): void {
    const { buf: b, layout: l, beats } = this;
    const { scale: s } = l;
    const deep = l.focal > 0;
    const line = Math.max(1, Math.round(s)) * (deep ? 2 : 1);
    const width = l.lane * 4;
    let o = this.quad(C.Highway, Space.Plane);
    b[o] = l.left;
    b[o + 1] = l.top;
    b[o + 2] = width;
    b[o + 3] = l.bottom - l.top;
    b[o + 11] = HIGHWAY_ALPHA;
    // Dark glass: the video wall shows through where the highway begins.
    if (deep) b[o + 12] = 0.86;

    const speed = l.travel / this.approachMs;
    const past = (l.dir === 1 ? l.bottom - l.receptor : l.receptor - l.top) / speed;
    while (this.firstBeat < beats.length && beats[this.firstBeat] < t - past) this.firstBeat++;
    for (let i = this.firstBeat; i < beats.length && beats[i] < t + this.approachMs; i++) {
      const bar = (i - this.downbeat) % 4 === 0;
      if (!bar && !deep) continue;
      const away = (beats[i] - t) * speed;
      const y = l.receptor - l.dir * away;
      const near = Math.min(1, ((l.travel - away) / l.travel) * 5);
      o = this.quad(C.Line, Space.Plane);
      b[o] = l.left;
      b[o + 1] = y - line / 2;
      b[o + 2] = width;
      b[o + 3] = line;
      b[o + 11] = (deep ? (bar ? 0.16 : 0.06) : 0.09) * near;
    }
    if (this.fever > 0) drawFeverEdges(this, l, Math.round(this.fever * 1000), Math.round(pulse * 1000));
    for (let i = 0; i < 5; i++) {
      const edge = i === 0 || i === 4;
      const x = l.left + i * l.lane;
      if (edge && deep) {
        o = this.quad(C.EdgeGlow, Space.Plane);
        b[o] = x - 5 * s;
        b[o + 1] = l.top;
        b[o + 2] = 10 * s;
        b[o + 3] = l.bottom - l.top;
        b[o + 6] = 20 * s;
        b[o + 7] = 1;
        b[o + 11] = 0.3 + 0.35 * pulse;
        o = this.quad(C.Edge, Space.Plane);
        b[o] = x - 2 * s;
        b[o + 1] = l.top;
        b[o + 2] = 4 * s;
        b[o + 3] = l.bottom - l.top;
        b[o + 11] = 0.95;
        continue;
      }
      o = this.quad(C.Line, Space.Plane);
      b[o] = x - (i === 4 ? line : i === 0 ? 0 : line >> 1);
      b[o + 1] = l.top;
      b[o + 2] = line;
      b[o + 3] = l.bottom - l.top;
      b[o + 11] = SEPARATOR_ALPHA * (edge || deep ? 2 : 1);
    }
  }

  private drawLanes(now: number): void {
    const { buf: b, layout: l } = this;
    const { scale: s } = l;
    const deep = l.focal > 0;
    const x0 = l.left + (l.lane - l.noteW) / 2;
    const beamLength = Math.round(l.travel * (deep ? 0.75 : 0.5));
    for (let lane = 0; lane < 4; lane++) {
      const color = C.Lane + lane;
      const age = Math.max(0, now - this.laneUpAt[lane]) / BEAM_MS;
      const lit = this.laneDown[lane] ? 1 : age < 1 ? (1 - age) * (1 - age) : 0;
      if (lit > 0 && !this.reducedMotion) {
        // A long fade towards the notes and a short one behind the receptor.
        for (let part = 0; part < 2; part++) {
          const above = (part === 0) === (l.dir === 1);
          const length = part === 0 ? beamLength : l.noteH;
          const o = this.quad(color, Space.Plane);
          b[o] = l.left + lane * l.lane + s;
          b[o + 1] = Math.round(above ? l.receptor - length : l.receptor);
          b[o + 2] = l.lane - 2 * s;
          b[o + 3] = length;
          b[o + 7] = 0.6;
          b[o + 11] = (deep ? 0.28 : 0.2) * lit;
          b[o + 12] = above ? 0 : 1;
          b[o + 13] = above ? 1 : 0;
        }
      }
      this.cut(lane, color, x0 + lane * l.lane, l.receptor, l.noteW, 0, 0.06 + 0.5 * lit);
      this.cut(lane, color, x0 + lane * l.lane, l.receptor, l.noteW, 4 * s, 0.65 + 0.35 * lit);
    }
  }

  /**
   * The shape of a note in `lane`, facing the player, `size` wide, its middle on the highway at `y`.
   * A stroke of 0 fills it.
   */
  cut(lane: number, color: number, x: number, y: number, size: number, stroke: number, alpha: number): number {
    const { buf: b, shape } = this;
    const o = this.quad(color, Space.Upright);
    const height = size * shape.height;
    b[o] = x;
    b[o + 1] = y - height / 2;
    b[o + 2] = size;
    b[o + 3] = height;
    b[o + 4] = size * shape.corner;
    b[o + 5] = stroke;
    b[o + 11] = alpha;
    b[o + 17] = y;
    b[o + 19] = shape.kinds[lane];
    return o;
  }

  private drawNotes(t: number, now: number): void {
    const { buf: b, layout: l, data, shape, veil } = this;
    const { times, ends, lanes, holds, state, count } = data;
    const { scale: s, noteH, noteW, receptor, dir } = l;
    const deep = l.focal > 0;
    const speed = l.travel / this.approachMs;
    const fadeIn = deep ? 1 / (l.travel * 0.1) : 1 / (56 * s);
    // Under the score strip a note must not show before it is inside.
    const enter = l.travel - (l.narrow && !deep ? noteH / 2 : 0);
    const x0 = l.left + (l.lane - noteW) / 2;
    // In perspective a note must leave before it gets behind the camera.
    const exit = (dir === 1 ? l.bottom - receptor : receptor - l.top) + (deep ? 0 : noteH);
    const inset = noteW * shape.body;
    const end = noteW * shape.tail;
    const body = noteW - 2 * inset;
    const rim = Math.max(3 * s, noteW * 0.055);
    const pictured = this.skin === 'image' && this.picture !== null;
    const past = t - exit / speed;
    const ahead = t + this.approachMs;
    let i = this.firstNote;
    while (i < count && (state[i] === NoteState.Done || ends[i] < past)) i++;
    this.firstNote = i;
    let last = i;
    while (last < count && times[last] < ahead) last++;

    for (; i < last; i++) {
      if (!holds[i]) continue;
      const st = state[i];
      if (st === NoteState.Done || ends[i] < past) continue;
      const lane = lanes[i];
      const color = C.Hold + lane;
      const holding = st === NoteState.Holding;
      const lost = st === NoteState.Dropped || st === NoteState.Missed;
      // Distances from the receptor towards where notes come from.
      let near = (times[i] - t) * speed;
      if (holding && near < 0) near = 0;
      if (near < -exit) near = -exit;
      const tail = (ends[i] - t) * speed;
      if (tail <= near) continue;
      const x = x0 + lane * l.lane;
      const far = Math.min(tail, l.travel);
      const alpha = holding ? 0.72 : lost ? 0.14 : 0.5;
      if (veil) this.drawVeiled(veil, color, x + inset, body, near, far, alpha, deep && tail >= l.travel);
      else if (far > near) {
        const o = this.quad(color, Space.Plane);
        b[o] = x + inset;
        b[o + 1] = dir === 1 ? receptor - far : receptor + near;
        b[o + 2] = body;
        b[o + 3] = far - near;
        b[o + 11] = alpha;
        // The far end of the highway is no edge: long holds come out of the dark there.
        if (deep && tail >= l.travel) b[o + 12] = 0.2;
      }
      let show = Math.min(1, Math.max(0, (enter - tail) * fadeIn));
      if (veil) show *= veil.at(tail / l.travel);
      if (show > 0) {
        // The time to let go has the shape of a note as well. The dark one keeps the body from shining through.
        const y = receptor - dir * tail;
        this.cut(lane, C.Highway, x + end, y, noteW - 2 * end, 0, show);
        this.cut(lane, color, x + end, y, noteW - 2 * end, 0, alpha * show);
        this.cut(lane, lost ? color : C.Rim, x + end, y, noteW - 2 * end, 3 * s, (lost ? 0.3 : 0.85) * show);
      }
      if (holding && !this.reducedMotion) {
        const o = this.cut(lane, color, x, receptor, noteW, 0, deep ? 0.55 : 0.3);
        b[o + 6] = (deep ? 24 : 14) * s;
        b[o + 7] = 1;
      }
    }

    // Far to near, so that nearer notes cover farther ones.
    for (i = last - 1; i >= this.firstNote; i--) {
      const st = state[i];
      if (st === NoteState.Done) continue;
      let away = (times[i] - t) * speed;
      if (st === NoteState.Holding && away < 0) away = 0;
      if (away < -exit) continue;
      const lost = st === NoteState.Dropped || st === NoteState.Missed;
      const lane = lanes[i];
      const x = x0 + lane * l.lane;
      const y = receptor - dir * away;
      let alpha = (lost ? 0.28 : 1) * Math.min(1, Math.max(0, (enter - away) * fadeIn));
      // What is being held is no secret any more.
      if (veil && st !== NoteState.Holding) alpha *= veil.at(away / l.travel);
      if (alpha === 0) continue;
      const o = this.cut(lane, C.Lane + lane, x, y, noteW, 0, alpha);
      if (pictured) {
        b[o + 15] = this.tint ? 1 : 0;
        b[o + 19] = Kind.Picture;
      } else b[o + 15] = shape.shine;
      // A rim keeps the note readable on any picture. Without a tint it also tells the lanes apart.
      if (!lost) this.cut(lane, pictured && !this.tint ? C.Lane + lane : C.Rim, x, y, noteW, rim, alpha);
    }

    if (this.reducedMotion || this.effect === 'none' || (!deep && !this.drawn)) return;
    life[TIME] = now / 1000;
    // A held note keeps throwing light.
    for (i = this.firstNote; i < last; i++) {
      if (state[i] !== NoteState.Holding) continue;
      const lane = lanes[i];
      if (this.drawn) {
        this.drawn.held(this, lane);
        continue;
      }
      for (let k = 0; k < HOLD_SPARKS; k++) {
        const life = (now / 420 + k / HOLD_SPARKS + lane * 0.13) % 1;
        const v = (k * 5 + lane * 3 + Math.floor(now / 420 + k / HOLD_SPARKS + lane * 0.13)) & 15;
        this.drawSpark(C.White, x0 + lane * l.lane + noteW / 2, SPARK_X[v], SPARK_Y[v], life, 0.8);
      }
    }
  }

  /** The bar of a long note, piece by piece: what comes into sight, what is clear, what fades away. */
  private drawVeiled(veil: Veil, color: number, x: number, width: number, near: number, far: number, alpha: number, open: boolean): void {
    const { buf: b, layout: l } = this;
    for (let part = 0; part < 3; part++) {
      const from = Math.max(near, (part === 0 ? veil.near[0] : part === 1 ? veil.near[1] : veil.far[0]) * l.travel);
      const to = Math.min(far, (part === 0 ? veil.near[1] : part === 1 ? veil.far[0] : veil.far[1]) * l.travel);
      if (to <= from) continue;
      const o = this.quad(color, Space.Plane);
      b[o] = x;
      b[o + 1] = l.dir === 1 ? l.receptor - to : l.receptor + from;
      b[o + 2] = width;
      b[o + 3] = to - from;
      b[o + 11] = alpha;
      const up = l.dir === 1 ? 12 : 13;
      b[o + up] = open && to === far ? 0.2 : veil.at(to / l.travel);
      b[o + 25 - up] = veil.at(from / l.travel);
    }
  }

  /** `life` from 0 to 1: flies out, slows down and falls a little. */
  private drawSpark(color: number, x: number, vx: number, vy: number, life: number, power: number): void {
    const { buf: b, layout: l } = this;
    const { scale: s } = l;
    const left = 1 - life;
    const out = 1 - left * left;
    const reach = l.lane * 0.9 * power;
    const size = (1.5 + 4.5 * left) * s;
    const o = this.quad(color, Space.Upright);
    b[o] = x + vx * (l.noteW * 0.3 + out * reach * 0.8) - size / 2;
    b[o + 1] = l.receptor - vy * out * reach * 1.15 + life * life * reach * 0.35 - size / 2;
    b[o + 2] = size;
    b[o + 3] = size;
    b[o + 4] = size;
    b[o + 7] = 0.8;
    b[o + 11] = left;
    b[o + 17] = l.receptor;
  }

  private drawBursts(now: number): void {
    const { buf: b, layout: l } = this;
    const { scale: s, noteW, receptor } = l;
    const deep = l.focal > 0;
    const calm = this.reducedMotion;
    if (this.effect === 'none') return;
    if (this.drawn && !calm) {
      this.drawEffect(this.drawn, now);
      return;
    }
    for (let k = 0; k < BURSTS; k++) {
      const age = Math.max(0, now - this.burstAt[k]) / BURST_MS;
      if (age >= 1) continue;
      const kind = this.burstKind[k];
      const lane = this.burstLane[k];
      const power = BURST_POWER[kind];
      const left = 1 - age;
      const out = 1 - left * left * left;
      const x = l.left + lane * l.lane + (l.lane - noteW) / 2;
      const color = kind === 0 ? C.Lane + lane : C.Judge + kind;
      const grow = calm ? 0 : out * (deep ? 28 : 20) * power * s;
      if (age < 0.6) {
        const flash = 1 - age / 0.6;
        const o = this.cut(lane, color, x, receptor, noteW, 0, 0.65 * power * flash * flash);
        b[o + 6] = calm ? 0 : (deep ? 26 : 16) * s;
        b[o + 7] = 0.8;
      }
      const o = this.cut(lane, color, x - grow, receptor, noteW + 2 * grow, (1.5 + 4.5 * left) * s, power * left * left);
      b[o + 7] = 0.5;
      if (calm) continue;
      for (let i = 0; i < SPARKS[kind]; i++) {
        const v = (k * 3 + i) & 15;
        this.drawSpark(i % 3 === 0 ? C.White : color, x + noteW / 2, SPARK_X[v], SPARK_Y[v], age, deep ? power * 0.8 : 0.5);
      }
    }
  }

  private drawEffect(effect: Effect, now: number): void {
    for (let k = 0; k < BURSTS; k++) {
      const age = Math.max(0, now - this.burstAt[k]);
      if (age >= effect.ms) continue;
      life[AGE] = age / effect.ms;
      life[POWER] = BURST_POWER[this.burstKind[k]];
      life[TIME] = age / 1000;
      effect.hit(this, k);
    }
  }

  private drawCombo(now: number): void {
    const { buf: b, layout: l, atlas } = this;
    const mid = l.comboX;
    const deep = l.focal > 0;
    if (this.combo > 1 && l.comboText > 0) {
      // Every fiftieth hit in a row lands harder.
      const round = this.combo % 50 === 0;
      const age = Math.max(0, now - this.popAt) / (round ? POP_MS * 3 : POP_MS);
      const pop = age < 1 && !this.reducedMotion ? 1 + (round ? 0.45 : 0.14) * (1 - age) * (1 - age) : 1;
      const color = round && age < 1 ? C.Accent : C.Text;
      let digits = 1;
      for (let v = this.combo; v >= 10; v = (v / 10) | 0) digits++;
      const step = atlas.advanceBig * pop;
      let v = this.combo;
      for (let d = digits - 1; d >= 0; d--) {
        const slot = Glyph.Big + (v % 10);
        v = (v / 10) | 0;
        const o = this.glyph(slot, color);
        const w = atlas.w[slot] * pop;
        const h = atlas.h[slot] * pop;
        const x = mid + (d - digits / 2) * step;
        b[o] = pop === 1 ? Math.round(x) : x;
        b[o + 1] = pop === 1 ? Math.round(l.combo - h / 2) : l.combo - h / 2;
        b[o + 2] = w;
        b[o + 3] = h;
        b[o + 11] = l.comboX === l.cx ? 0.5 : 0.85;
      }
      if (l.comboX !== l.cx) {
        const o = this.glyph(Glyph.Combo, C.Muted);
        b[o] = Math.round(mid - atlas.w[Glyph.Combo] / 2);
        b[o + 1] = Math.round(l.combo + l.comboText * 0.5);
      }
    }
    const age = Math.max(0, now - this.wordAt) / WORD_MS;
    if (age >= 1) return;
    const alpha = age < 0.55 ? 1 : 1 - (age - 0.55) / 0.45;
    const pop = deep && age < 0.16 && !this.reducedMotion ? 1 + 0.25 * (1 - age / 0.16) ** 2 : 1;
    const slot = Glyph.Word + this.word;
    const y = l.wordY;
    let o = this.glyph(slot, C.Judge + this.word);
    b[o] = l.cx - (atlas.w[slot] * pop) / 2;
    b[o + 1] = y - (atlas.h[slot] * (pop - 1)) / 2;
    b[o + 2] = atlas.w[slot] * pop;
    b[o + 3] = atlas.h[slot] * pop;
    b[o + 11] = alpha;
    if (this.side === 0) return;
    const mark = this.side < 0 ? Glyph.Early : Glyph.Late;
    o = this.glyph(mark, C.Text);
    b[o] = Math.round(l.cx - atlas.w[mark] / 2 + this.side * l.lane * (deep ? 0.35 : 0.55));
    b[o + 1] = Math.round(y + l.wordText * 1.35);
    b[o + 11] = alpha * 0.8;
  }

  private drawErrorBar(now: number): void {
    const { buf: b, layout: l } = this;
    const { scale: s } = l;
    const mid = l.left + l.lane * 2;
    const half = l.lane * 1.25;
    // Zones from ok to perfect, each on top of the wider one.
    for (let j = 3; j >= 0; j--) {
      const w = (half * WINDOWS[j]) / HIT_WINDOW;
      const o = this.quad(C.Judge + j);
      b[o] = mid - w;
      b[o + 1] = l.errorBar - 1.5 * s;
      b[o + 2] = 2 * w;
      b[o + 3] = 3 * s;
      b[o + 4] = 1.5 * s;
      b[o + 11] = 0.16;
    }
    let o = this.quad(C.Text);
    b[o] = mid - s;
    b[o + 1] = l.errorBar - 7 * s;
    b[o + 2] = 2 * s;
    b[o + 3] = 14 * s;
    b[o + 11] = 0.55;
    for (let k = 0; k < TICKS; k++) {
      const age = Math.max(0, now - this.tickAt[k]) / TICK_MS;
      if (age >= 1) continue;
      const e = this.tickError[k];
      const a = e < 0 ? -e : e;
      const j = a <= WINDOWS[0] ? 0 : a <= WINDOWS[1] ? 1 : a <= WINDOWS[2] ? 2 : 3;
      o = this.quad(C.Judge + j);
      b[o] = mid + (e / HIT_WINDOW) * half - s;
      b[o + 1] = l.errorBar - 5 * s;
      b[o + 2] = 2 * s;
      b[o + 3] = 10 * s;
      b[o + 4] = s;
      b[o + 11] = 0.85 * (1 - age);
    }
  }

  private drawScore(now: number): void {
    const { buf: b, layout: l, atlas } = this;
    const { scale: s } = l;
    let o = this.quad(C.Text);
    b[o] = 0;
    b[o + 1] = l.progress;
    b[o + 2] = l.width;
    b[o + 3] = 3 * s;
    b[o + 11] = 0.1;
    o = this.quad(C.Text);
    b[o] = 0;
    b[o + 1] = l.progress;
    b[o + 2] = l.width * this.songProgress;
    b[o + 3] = 3 * s;
    b[o + 11] = 0.8;

    const gap = this.score - this.shownScore;
    const dt = now - this.lastNow;
    if (gap < 1 || this.reducedMotion || dt > 100 || dt < 0) this.shownScore = this.score;
    else this.shownScore += gap * Math.min(1, dt / 70);

    if (l.hudBacked) {
      const rows = l.scoreText * 2.7 + (this.racing && !l.narrow ? l.accuracyText : 0);
      o = this.quad(C.Highway);
      b[o] = l.hudRight - l.scoreText * 7.5;
      b[o + 1] = l.hudTop;
      b[o + 2] = l.scoreText * 7.7;
      b[o + 3] = rows;
      b[o + 4] = l.scoreText;
      b[o + 6] = 30 * s;
      b[o + 11] = 0.85;
    }
    this.drawRank();

    // Seven fixed places; leading zeros stay as faint placeholders.
    let v = Math.round(this.shownScore);
    let x = l.hudRight;
    for (let place = 0; place < 7; place++) {
      const lit = v > 0 || place === 0;
      if (place === 3 || place === 6) {
        x -= atlas.w[Glyph.Comma];
        o = this.glyph(Glyph.Comma, C.Text);
        b[o] = x;
        b[o + 1] = l.hudTop;
        b[o + 11] = lit ? 1 : 0.2;
      }
      x -= atlas.advanceScore;
      o = this.glyph(Glyph.Score + (v % 10), C.Text);
      b[o] = x;
      b[o + 1] = l.hudTop;
      b[o + 11] = lit ? 1 : 0.2;
      v = (v / 10) | 0;
    }

    v = Math.floor(this.accuracy * 10000 + 1e-6);
    const y = l.hudTop + Math.round(l.scoreText * 1.24) + Math.round((l.narrow ? 14 : 30) * s);
    x = l.hudRight - atlas.w[Glyph.Percent];
    o = this.glyph(Glyph.Percent, C.Muted);
    b[o] = x;
    b[o + 1] = y;
    for (let place = 0; place < 3 || v > 0; place++) {
      if (place === 2) {
        x -= atlas.w[Glyph.Dot];
        o = this.glyph(Glyph.Dot, C.Text);
        b[o] = x;
        b[o + 1] = y;
      }
      x -= atlas.advanceAccuracy;
      o = this.glyph(Glyph.Accuracy + (v % 10), C.Text);
      b[o] = x;
      b[o + 1] = y;
      b[o + 11] = 0.85;
      v = (v / 10) | 0;
    }
  }

  /** A bar that fills with the score, and the rank it is worth so far. */
  private drawRank(): void {
    const { buf: b, layout: l, atlas } = this;
    const { scale: s } = l;
    const h = 6 * s;
    const x0 = l.hudRight - l.gauge;
    const y0 = l.hudTop + Math.round(l.scoreText * 1.24);
    const filled = Math.min(1, this.shownScore / 1e6);
    let rank = 0;
    while (rank < RANKS.length && this.shownScore >= RANKS[rank]) rank++;
    const color = rank >= 4 ? C.Accent : C.Text;
    let o = this.quad(C.Text);
    b[o] = x0;
    b[o + 1] = y0;
    b[o + 2] = l.gauge;
    b[o + 3] = h;
    b[o + 4] = 2 * s;
    b[o + 11] = 0.2;
    if (filled > 0) {
      o = this.quad(color);
      b[o] = x0;
      b[o + 1] = y0;
      b[o + 2] = l.gauge * filled;
      b[o + 3] = h;
      b[o + 4] = 2 * s;
    }
    // C, B, A and S; SS is left as a surprise.
    for (let i = 0; i < 4; i++) {
      const x = x0 + (l.gauge * RANKS[i]) / 1e6;
      const reached = rank > i;
      o = this.quad(reached ? C.Highway : C.Text);
      b[o] = x - s;
      b[o + 1] = y0;
      b[o + 2] = 2 * s;
      b[o + 3] = h;
      b[o + 11] = 0.8;
      if (l.narrow) continue;
      const slot = Glyph.Mark + i;
      o = this.glyph(slot, reached ? color : C.Muted);
      b[o] = Math.round(x - atlas.w[slot] / 2);
      b[o + 1] = y0 + Math.round(10 * s);
      b[o + 11] = reached ? 1 : 0.8;
    }
    const slot = Glyph.Rank + rank;
    o = this.glyph(slot, color);
    b[o] = Math.round(x0 - atlas.w[slot] - 14 * s);
    b[o + 1] = Math.round(l.hudTop + l.scoreText * 0.72 - atlas.h[slot] / 2);
  }

  private drawCountdown(): void {
    const { buf: b, layout: l, atlas } = this;
    const slot = Glyph.Count + this.countdown;
    const mid = l.cx;
    const y = l.middle;
    const size = l.bigText * 1.9;
    const swell = this.reducedMotion ? 0 : this.countPhase * 10 * l.scale;
    let o = this.quad(C.Highway);
    b[o] = mid - size / 2;
    b[o + 1] = y - size / 2;
    b[o + 2] = size;
    b[o + 3] = size;
    b[o + 4] = 5 * l.scale;
    b[o + 11] = 0.92;
    o = this.quad(C.Accent);
    b[o] = mid - size / 2 - swell;
    b[o + 1] = y - size / 2 - swell;
    b[o + 2] = size + 2 * swell;
    b[o + 3] = size + 2 * swell;
    b[o + 4] = 5 * l.scale + swell;
    b[o + 5] = 2.5 * l.scale;
    b[o + 11] = 1 - this.countPhase * 0.85;
    o = this.glyph(slot, C.Accent);
    b[o] = Math.round(mid - atlas.w[slot] / 2);
    b[o + 1] = Math.round(y - atlas.h[slot] / 2);
  }

  // ---------------------------------------------------------------- set-up

  private readonly onResize = (entries: ResizeObserverEntry[]): void => {
    const entry = entries[entries.length - 1];
    const box = entry.devicePixelContentBoxSize?.[0];
    const width = entry.contentRect.width * devicePixelRatio;
    const height = entry.contentRect.height * devicePixelRatio;
    // Device emulation reports this box in CSS pixels, so only take it as a rounding correction.
    if (box && Math.abs(box.inlineSize - width) < 2) this.resize(box.inlineSize, box.blockSize);
    else this.resize(width, height);
  };

  /** Real device pixels of the canvas box. */
  private resize(width: number, height: number): void {
    if (width === this.boxWidth && height === this.boxHeight) return;
    this.boxWidth = width;
    this.boxHeight = height;
    this.relayout();
  }

  private relayout(): void {
    const dpr = devicePixelRatio || 1;
    const { quality } = StageRenderer.pace;
    let scale = Math.min(dpr, quality === 2 ? MAX_DPR : quality === 1 ? 1.5 : 1);
    const width = Math.round((this.boxWidth * scale) / dpr);
    const height = Math.round((this.boxHeight * scale) / dpr);
    if (this.modelWidth && width > 1) scale = width / this.modelWidth;
    this.layout = layoutStage(Math.max(1, width), Math.max(1, height), scale, this.scroll, this.safe, this.view, this.hud, this.stageShape);
    if (width < 2 || height < 2) return;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.applyViewport();
    this.refreshAtlas();
    this.onLayout?.();
  }

  private applyViewport(): void {
    if (!this.program) return;
    const { gl, layout: l } = this;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.program.program);
    gl.uniform2f(this.program.view, this.canvas.width, this.canvas.height);
    gl.uniform4f(this.program.cam, l.cx, l.receptor, l.horizon, l.focal);
    this.scenery?.resize(l);
    if (this.scenery) this.scenery.crowd = StageRenderer.pace.quality > 0;
  }

  private readonly onLost = (e: Event): void => {
    e.preventDefault(); // otherwise the browser never restores it
    this.program = null;
    this.scenery = null;
    this.onContextLost?.();
  };

  private readonly onRestored = (): void => {
    this.program = this.createProgram();
    this.applyViewport();
    this.refreshAtlas();
    this.uploadPicture();
    this.onLayout?.();
  };

  private createProgram(): Program {
    const { gl } = this;
    const program = buildProgram(gl, VERTEX, FRAGMENT);
    gl.useProgram(program);
    const arrays: WebGLVertexArrayObject[] = [];
    const buffers: WebGLBuffer[] = [];
    // Rotating buffers: never write to one the GPU may still be reading.
    for (let i = 0; i < BUFFERS; i++) {
      const array = gl.createVertexArray();
      const buffer = gl.createBuffer();
      gl.bindVertexArray(array);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, this.buf.byteLength, gl.DYNAMIC_DRAW);
      for (let a = 0; a < FLOATS / 4; a++) {
        gl.enableVertexAttribArray(a);
        gl.vertexAttribPointer(a, 4, gl.FLOAT, false, FLOATS * 4, a * 16);
        gl.vertexAttribDivisor(a, 1);
      }
      arrays.push(array);
      buffers.push(buffer);
    }
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const picture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, picture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(gl.getUniformLocation(program, 'u_picture'), 2);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0);
    this.buildScenery(true);
    return {
      program,
      view: gl.getUniformLocation(program, 'u_view')!,
      cam: gl.getUniformLocation(program, 'u_cam')!,
      fade: gl.getUniformLocation(program, 'u_fade')!,
      arrays,
      buffers,
      texture,
      picture,
    };
  }

  /** A place is only built when it is chosen. Without its picture, the player's own is plain. */
  private buildScenery(first = false): void {
    const { gl } = this;
    if (!first && !this.program) return;
    this.scenery?.destroy();
    const own = this.background === 'image';
    const scenery = new Scenery(gl, SCENES[own && !this.backdrop ? 'plain' : this.background]);
    scenery.light = this.light;
    scenery.dim = this.dim;
    const art = own ? this.backdrop : this.art;
    if (art) scenery.setArt(art);
    scenery.setColors(this.colors);
    this.scenery = scenery;
    if (!first) this.applyViewport();
  }

  /** It stays bound to a unit of its own. */
  private uploadPicture(): void {
    if (!this.program || !this.picture) return;
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.program.picture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.picture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** The context itself stays: the next session on this canvas gets the same one. */
  private dropProgram(): void {
    const p = this.program;
    const scenery = this.scenery;
    this.program = null;
    this.scenery = null;
    if (!p || this.gl.isContextLost()) return;
    for (const a of p.arrays) this.gl.deleteVertexArray(a);
    for (const b of p.buffers) this.gl.deleteBuffer(b);
    scenery?.destroy();
    this.gl.deleteTexture(p.texture);
    this.gl.deleteTexture(p.picture);
    this.gl.deleteProgram(p.program);
  }
}
