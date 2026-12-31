import type { Judgement } from '../types.ts';
import { GlyphAtlas, Glyph } from './atlas.ts';
import { NoteState } from './chart-data.ts';
import type { ChartData } from './chart-data.ts';
import { HIT_WINDOW, WINDOWS } from './judge.ts';
import { layoutStage, NO_INSETS } from './layout.ts';
import type { Insets, StageLayout } from './layout.ts';
import { FLOATS, FRAGMENT, VERTEX } from './shaders.ts';

export interface StagePalette {
  highway: string;
  /** How much of the page behind shows through the highway. */
  highwayAlpha: number;
  separator: string;
  separatorAlpha: number;
  outerNote: string;
  innerNote: string;
  /** Indexed by Judgement. */
  judgements: readonly [string, string, string, string, string];
  text: string;
  muted: string;
}

export const StagePalette: StagePalette = {
  highway: '#131a2b',
  highwayAlpha: 0.94,
  separator: '#ffffff',
  separatorAlpha: 0.06,
  outerNote: '#dfe9ff',
  innerNote: '#ffb938',
  judgements: ['#dfe9ff', '#ffb938', '#4fd1b5', '#8a96b3', '#ff6b5e'],
  text: '#dfe9ff',
  muted: '#8a96b3',
};

/** Indices into the colour table. Judgements are JUDGE + n. */
const C = { Highway: 0, Line: 1, Outer: 2, Inner: 3, Text: 4, Muted: 5, Judge: 6 } as const;
const LANE_COLOR = [C.Outer, C.Inner, C.Inner, C.Outer] as const;

const MAX_DPR = 2.5;
const CAPACITY = 3000;
const BUFFERS = 3;
const BEAM_MS = 120;
const POP_MS = 110;
const BURST_MS = 260;
const BURSTS = 24;
const WORD_MS = 620;
const TICKS = 32;
const TICK_MS = 3500;
const SPARKS = [6, 4, 2, 0, 0];
const BURST_POWER = [1, 0.85, 0.6, 0.4, 0];
/** Directions of the sparks, up and outwards; a fixed table instead of random numbers. */
const SPARK_X = [-0.92, 0.88, -0.5, 0.56, -0.16, 0.22, 0.74, -0.7];
const SPARK_Y = [0.42, 0.5, 0.86, 0.8, 1, 0.94, 0.3, 0.66];

interface Program {
  program: WebGLProgram;
  view: WebGLUniformLocation;
  fade: WebGLUniformLocation;
  arrays: WebGLVertexArrayObject[];
  buffers: WebGLBuffer[];
  texture: WebGLTexture;
}

/**
 * Draws the whole stage with one instanced draw call. Drawing code writes
 * straight into the instance array and passes only integers between functions,
 * because boxed doubles would be garbage.
 */
export class StageRenderer {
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
  layout: StageLayout;
  onLayout: (() => void) | null = null;
  onContextLost: (() => void) | null = null;

  private readonly canvas: HTMLCanvasElement;
  private readonly gl: WebGL2RenderingContext;
  private readonly atlas = new GlyphAtlas();
  private readonly data: ChartData;
  private readonly beats: Float64Array;
  private readonly downbeat: number;
  private readonly palette: StagePalette;
  private readonly colors = new Float32Array(3 * 11);
  private safe: Insets;
  private scroll: 'down' | 'up';
  private program: Program | null = null;
  private frame = 0;
  private readonly buf = new Float32Array(CAPACITY * FLOATS);
  private n = 0;

  // Window of notes and beats that can be on screen.
  private firstNote = 0;
  private firstBeat = 0;

  private readonly laneDown = new Uint8Array(4);
  private readonly laneUpAt = new Float64Array(4).fill(-1e9);
  private readonly burstAt = new Float64Array(BURSTS).fill(-1e9);
  private readonly burstLane = new Uint8Array(BURSTS);
  private readonly burstKind = new Uint8Array(BURSTS);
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
    safe: Insets = NO_INSETS,
    palette: StagePalette = StagePalette,
  ) {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
      desynchronized: true,
      powerPreference: 'high-performance',
      premultipliedAlpha: true,
      depth: false,
      stencil: false,
    });
    if (!gl) throw new Error('This browser has no WebGL 2, which the stage needs.');
    this.canvas = canvas;
    this.gl = gl;
    this.data = data;
    this.beats = Float64Array.from(beats);
    this.downbeat = downbeat;
    this.scroll = scroll;
    this.safe = safe;
    this.palette = palette;
    const { highway, separator, outerNote, innerNote, text, muted, judgements } = palette;
    [highway, separator, outerNote, innerNote, text, muted, ...judgements].forEach((hex, i) => {
      const v = parseInt(hex.slice(1), 16);
      this.colors.set([(v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255], i * 3);
    });
    canvas.style.display = 'block';
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    this.layout = layoutStage(1, 1, 1, scroll, safe);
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

  destroy(): void {
    this.observer.disconnect();
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    this.dropProgram();
  }

  /** Redraw the text, e.g. once the web font has arrived. */
  refreshAtlas(): void {
    if (this.layout.width < 2 || this.layout.height < 2) return;
    this.atlas.draw(this.layout);
    if (!this.program) return;
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.program.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.atlas.canvas);
  }

  setScroll(scroll: 'down' | 'up'): void {
    if (scroll === this.scroll) return;
    this.scroll = scroll;
    this.relayout();
  }

  setSafeArea(safe: Insets): void {
    this.safe = safe;
    this.relayout();
  }

  /** Forget effects and start from `t`. */
  reset(): void {
    this.seek();
    this.laneDown.fill(0);
    this.laneUpAt.fill(-1e9);
    this.burstAt.fill(-1e9);
    this.tickAt.fill(-1e9);
    this.popAt = -1e9;
    this.wordAt = -1e9;
    this.shownScore = 0;
    this.countdown = 0;
  }

  /** Time went backwards: widen the window again. */
  seek(): void {
    this.firstNote = 0;
    this.firstBeat = 0;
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
    this.n = 0;
    this.drawHighway(t);
    this.drawLanes(now);
    if (this.countdown > 0) this.drawCountdown();
    else if (this.hud) this.drawCombo(now);
    this.drawNotes(t);
    this.drawBursts(now);
    if (this.hud) {
      this.drawErrorBar(now);
      this.drawScore(now);
    }
    this.lastNow = now;

    const { gl } = this;
    this.frame = (this.frame + 1) % BUFFERS;
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform1f(p.fade, this.fade);
    gl.bindVertexArray(p.arrays[this.frame]);
    gl.bindBuffer(gl.ARRAY_BUFFER, p.buffers[this.frame]);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.buf, 0, this.n * FLOATS);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.n);
  }

  // ---------------------------------------------------------------- pieces

  /** Reserves an instance with plain defaults and returns its offset. */
  private quad(color: number): number {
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
    return o;
  }

  /** Reserves a glyph instance; the caller sets position, size and alpha. */
  private glyph(slot: number, color: number): number {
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

  private drawHighway(t: number): void {
    const { buf: b, layout: l, beats } = this;
    const line = Math.max(1, Math.round(l.scale));
    let o = this.quad(C.Highway);
    b[o] = l.left;
    b[o + 1] = l.top;
    b[o + 2] = l.lane * 4;
    b[o + 3] = l.bottom - l.top;
    b[o + 11] = this.palette.highwayAlpha;

    const speed = l.travel / this.approachMs;
    const past = (l.dir === 1 ? l.bottom - l.receptor : l.receptor - l.top) / speed;
    while (this.firstBeat < beats.length && beats[this.firstBeat] < t - past) this.firstBeat++;
    for (let i = this.firstBeat; i < beats.length && beats[i] < t + this.approachMs; i++) {
      if ((i - this.downbeat) % 4 !== 0) continue;
      const away = (beats[i] - t) * speed;
      o = this.quad(C.Line);
      b[o] = l.left;
      b[o + 1] = l.receptor - l.dir * away - line / 2;
      b[o + 2] = l.lane * 4;
      b[o + 3] = line;
      b[o + 11] = 0.09 * Math.min(1, (l.travel - away) / (60 * l.scale));
    }
    for (let i = 0; i < 5; i++) {
      o = this.quad(C.Line);
      b[o] = l.left + i * l.lane - (i === 4 ? line : i === 0 ? 0 : line >> 1);
      b[o + 1] = l.top;
      b[o + 2] = line;
      b[o + 3] = l.bottom - l.top;
      b[o + 11] = this.palette.separatorAlpha * (i === 0 || i === 4 ? 2 : 1);
    }
  }

  private drawLanes(now: number): void {
    const { buf: b, layout: l } = this;
    const { scale: s } = l;
    const x0 = l.left + (l.lane - l.noteW) / 2;
    const y0 = l.receptor - l.noteH / 2;
    const beamLength = Math.round(l.travel * 0.5);
    const radius = 5 * s;
    for (let lane = 0; lane < 4; lane++) {
      const color = LANE_COLOR[lane];
      const age = Math.max(0, now - this.laneUpAt[lane]) / BEAM_MS;
      const lit = this.laneDown[lane] ? 1 : age < 1 ? (1 - age) * (1 - age) : 0;
      if (lit > 0 && !this.reducedMotion) {
        // A long fade towards the notes and a short one behind the receptor.
        for (let part = 0; part < 2; part++) {
          const above = (part === 0) === (l.dir === 1);
          const length = part === 0 ? beamLength : l.noteH * 1.5;
          const o = this.quad(color);
          b[o] = l.left + lane * l.lane + s;
          b[o + 1] = Math.round(above ? l.receptor - length : l.receptor);
          b[o + 2] = l.lane - 2 * s;
          b[o + 3] = length;
          b[o + 7] = 0.6;
          b[o + 11] = 0.2 * lit;
          b[o + 12] = above ? 0 : 1;
          b[o + 13] = above ? 1 : 0;
        }
      }
      let o = this.quad(color);
      b[o] = x0 + lane * l.lane;
      b[o + 1] = y0;
      b[o + 2] = l.noteW;
      b[o + 3] = l.noteH;
      b[o + 4] = radius;
      b[o + 11] = 0.05 + 0.5 * lit;
      o = this.quad(color);
      b[o] = x0 + lane * l.lane;
      b[o + 1] = y0;
      b[o + 2] = l.noteW;
      b[o + 3] = l.noteH;
      b[o + 4] = radius;
      b[o + 5] = 2 * s;
      b[o + 11] = 0.5 + 0.5 * lit;
    }
  }

  private drawNotes(t: number): void {
    const { buf: b, layout: l, data } = this;
    const { times, ends, lanes, holds, state, count } = data;
    const { scale: s, noteH, noteW, receptor, dir } = l;
    const speed = l.travel / this.approachMs;
    const radius = 5 * s;
    const fadeIn = 1 / (56 * s);
    // Under the score strip a note must not show before it is inside.
    const enter = l.travel - (l.narrow ? noteH / 2 : 0);
    const x0 = l.left + (l.lane - noteW) / 2;
    const exit = (dir === 1 ? l.bottom - receptor : receptor - l.top) + noteH;
    const inset = 6 * s;
    const past = t - exit / speed;
    const ahead = t + this.approachMs;
    let i = this.firstNote;
    while (i < count && (state[i] === NoteState.Done || ends[i] < past)) i++;
    this.firstNote = i;

    for (; i < count && times[i] < ahead; i++) {
      if (!holds[i]) continue;
      const st = state[i];
      if (st === NoteState.Done || ends[i] < past) continue;
      const lane = lanes[i];
      const holding = st === NoteState.Holding;
      const lost = st === NoteState.Dropped || st === NoteState.Missed;
      // Distances from the receptor towards where notes come from.
      let near = (times[i] - t) * speed;
      if (holding && near < 0) near = 0;
      if (near < -exit) near = -exit;
      const tail = (ends[i] - t) * speed;
      if (tail <= near) continue;
      const x = x0 + lane * l.lane;
      // From the far edge of the head to the middle of the tail bar.
      near += noteH / 2;
      const far = Math.min(tail - 4 * s, l.travel);
      let o: number;
      if (far > near) {
        o = this.quad(LANE_COLOR[lane]);
        b[o] = x + inset;
        b[o + 1] = dir === 1 ? receptor - far : receptor + near;
        b[o + 2] = noteW - 2 * inset;
        b[o + 3] = far - near;
        b[o + 11] = holding ? 0.62 : lost ? 0.12 : 0.34;
      }
      const tailFade = Math.min(1, Math.max(0, (enter - tail) * fadeIn));
      if (tailFade > 0) {
        o = this.quad(LANE_COLOR[lane]);
        b[o] = x + inset;
        b[o + 1] = receptor - dir * tail - (dir === 1 ? 0 : 8 * s);
        b[o + 2] = noteW - 2 * inset;
        b[o + 3] = 8 * s;
        b[o + 4] = 3 * s;
        b[o + 11] = (lost ? 0.3 : 0.95) * tailFade;
      }
      if (holding && !this.reducedMotion) {
        o = this.quad(LANE_COLOR[lane]);
        b[o] = x;
        b[o + 1] = receptor - noteH / 2;
        b[o + 2] = noteW;
        b[o + 3] = noteH;
        b[o + 4] = radius;
        b[o + 6] = 14 * s;
        b[o + 7] = 1;
        b[o + 11] = 0.3;
      }
    }

    for (i = this.firstNote; i < count && times[i] < ahead; i++) {
      const st = state[i];
      if (st === NoteState.Done) continue;
      const holding = st === NoteState.Holding;
      let away = (times[i] - t) * speed;
      if (holding && away < 0) away = 0;
      if (away < -exit) continue;
      const lost = st === NoteState.Dropped || st === NoteState.Missed;
      const lane = lanes[i];
      const o = this.quad(LANE_COLOR[lane]);
      b[o] = x0 + lane * l.lane;
      b[o + 1] = receptor - dir * away - noteH / 2;
      b[o + 2] = noteW;
      b[o + 3] = noteH;
      b[o + 4] = radius;
      b[o + 11] = (lost ? 0.28 : 1) * Math.min(1, Math.max(0, (enter - away) * fadeIn));
      b[o + 14] = lost ? 0 : 3 * s;
    }
  }

  private drawBursts(now: number): void {
    const { buf: b, layout: l } = this;
    const { scale: s, noteH, noteW, receptor, dir } = l;
    const calm = this.reducedMotion;
    for (let k = 0; k < BURSTS; k++) {
      const age = Math.max(0, now - this.burstAt[k]) / BURST_MS;
      if (age >= 1) continue;
      const kind = this.burstKind[k];
      const lane = this.burstLane[k];
      const power = BURST_POWER[kind];
      const left = 1 - age;
      const out = 1 - left * left * left;
      const x = l.left + lane * l.lane + (l.lane - noteW) / 2;
      const grow = calm ? 0 : out * 20 * power * s;
      if (age < 0.6) {
        const flash = 1 - age / 0.6;
        const o = this.quad(C.Judge + kind);
        b[o] = x;
        b[o + 1] = receptor - noteH / 2;
        b[o + 2] = noteW;
        b[o + 3] = noteH;
        b[o + 4] = 5 * s;
        b[o + 6] = calm ? 0 : 16 * s;
        b[o + 7] = 0.8;
        b[o + 11] = 0.65 * power * flash * flash;
      }
      const o = this.quad(C.Judge + kind);
      b[o] = x - grow;
      b[o + 1] = receptor - noteH / 2 - grow;
      b[o + 2] = noteW + 2 * grow;
      b[o + 3] = noteH + 2 * grow;
      b[o + 4] = 5 * s + grow * 0.7;
      b[o + 5] = (1 + 2.5 * left) * s;
      b[o + 7] = 0.5;
      b[o + 11] = power * left * left;
      if (calm) continue;
      for (let i = 0; i < SPARKS[kind]; i++) {
        const v = (k + i) & 7;
        const size = (1.5 + 3 * left) * s;
        const o = this.quad(C.Judge + kind);
        b[o] = x + noteW / 2 + SPARK_X[v] * (noteW * 0.35 + out * 46 * s) - size / 2;
        b[o + 1] = receptor - dir * SPARK_Y[v] * out * 58 * s - size / 2;
        b[o + 2] = size;
        b[o + 3] = size;
        b[o + 4] = size;
        b[o + 7] = 0.7;
        b[o + 11] = left;
      }
    }
  }

  private drawCombo(now: number): void {
    const { buf: b, layout: l, atlas } = this;
    const mid = l.left + l.lane * 2;
    if (this.combo > 1) {
      const age = Math.max(0, now - this.popAt) / POP_MS;
      const pop = age < 1 && !this.reducedMotion ? 1 + 0.13 * (1 - age) * (1 - age) : 1;
      let digits = 1;
      for (let v = this.combo; v >= 10; v = (v / 10) | 0) digits++;
      const step = atlas.advanceBig * pop;
      let v = this.combo;
      for (let d = digits - 1; d >= 0; d--) {
        const slot = Glyph.Big + (v % 10);
        v = (v / 10) | 0;
        const o = this.glyph(slot, C.Text);
        const w = atlas.w[slot] * pop;
        const h = atlas.h[slot] * pop;
        const x = mid + (d - digits / 2) * step;
        b[o] = pop === 1 ? Math.round(x) : x;
        b[o + 1] = pop === 1 ? Math.round(l.combo - h / 2) : l.combo - h / 2;
        b[o + 2] = w;
        b[o + 3] = h;
        b[o + 11] = 0.92;
      }
    }
    const age = Math.max(0, now - this.wordAt) / WORD_MS;
    if (age >= 1) return;
    const alpha = age < 0.55 ? 1 : 1 - (age - 0.55) / 0.45;
    const slot = Glyph.Word + this.word;
    const y = l.combo + l.bigText * 0.62;
    let o = this.glyph(slot, C.Judge + this.word);
    b[o] = Math.round(mid - atlas.w[slot] / 2);
    b[o + 1] = Math.round(y);
    b[o + 11] = alpha;
    if (this.side === 0) return;
    const mark = this.side < 0 ? Glyph.Early : Glyph.Late;
    o = this.glyph(mark, C.Text);
    b[o] = Math.round(mid - atlas.w[mark] / 2 + this.side * l.lane * 0.55);
    b[o + 1] = Math.round(y + l.wordText * 1.35);
    b[o + 11] = alpha * 0.7;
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
    const y = l.hudTop + Math.round(l.scoreText * 1.18);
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

  private drawCountdown(): void {
    const { buf: b, layout: l, atlas } = this;
    const slot = Glyph.Count + this.countdown;
    const mid = l.left + l.lane * 2;
    const y = l.combo;
    const size = l.bigText * 1.9;
    const swell = this.reducedMotion ? 0 : this.countPhase * 10 * l.scale;
    let o = this.quad(C.Highway);
    b[o] = mid - size / 2;
    b[o + 1] = y - size / 2;
    b[o + 2] = size;
    b[o + 3] = size;
    b[o + 4] = 5 * l.scale;
    b[o + 11] = 0.92;
    o = this.quad(C.Inner);
    b[o] = mid - size / 2 - swell;
    b[o + 1] = y - size / 2 - swell;
    b[o + 2] = size + 2 * swell;
    b[o + 3] = size + 2 * swell;
    b[o + 4] = 5 * l.scale + swell;
    b[o + 5] = 2.5 * l.scale;
    b[o + 11] = 1 - this.countPhase * 0.85;
    o = this.glyph(slot, C.Inner);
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
    const scale = Math.min(dpr, MAX_DPR);
    const width = Math.round((this.boxWidth * scale) / dpr);
    const height = Math.round((this.boxHeight * scale) / dpr);
    this.layout = layoutStage(Math.max(1, width), Math.max(1, height), scale, this.scroll, this.safe);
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
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    this.gl.uniform2f(this.program.view, this.canvas.width, this.canvas.height);
  }

  private readonly onLost = (e: Event): void => {
    e.preventDefault(); // otherwise the browser never restores it
    this.program = null;
    this.onContextLost?.();
  };

  private readonly onRestored = (): void => {
    this.program = this.createProgram();
    this.applyViewport();
    this.refreshAtlas();
    this.onLayout?.();
  };

  private createProgram(): Program {
    const { gl } = this;
    const program = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
      const log = [gl.getProgramInfoLog(program)];
      for (const shader of gl.getAttachedShaders(program) ?? []) log.push(gl.getShaderInfoLog(shader));
      throw new Error(`Stage shader failed: ${log.join('\n')}`);
    }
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
      for (let a = 0; a < 4; a++) {
        gl.enableVertexAttribArray(a);
        gl.vertexAttribPointer(a, 4, gl.FLOAT, false, FLOATS * 4, a * 16);
        gl.vertexAttribDivisor(a, 1);
      }
      arrays.push(array);
      buffers.push(buffer);
    }
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0);
    return {
      program,
      view: gl.getUniformLocation(program, 'u_view')!,
      fade: gl.getUniformLocation(program, 'u_fade')!,
      arrays,
      buffers,
      texture,
    };
  }

  /** The context itself stays: the next session on this canvas gets the same one. */
  private dropProgram(): void {
    const p = this.program;
    this.program = null;
    if (!p || this.gl.isContextLost()) return;
    for (const a of p.arrays) this.gl.deleteVertexArray(a);
    for (const b of p.buffers) this.gl.deleteBuffer(b);
    this.gl.deleteTexture(p.texture);
    this.gl.deleteProgram(p.program);
  }
}
