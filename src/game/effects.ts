import type { EffectId } from '../types.ts';
import type { StageLayout } from './layout.ts';
import { C } from './palette.ts';
import { Kind, Space } from './shaders.ts';

/** How many hits can be seen at once. Newer ones replace the oldest. */
export const BURSTS = 24;
/** How strong a hit looks: perfect, great, good, ok, miss. */
export const BURST_POWER = [1, 0.8, 0.5, 0.3, 0];

/** What the renderer lends to an effect: its instance array and the pool of hits. */
export interface EffectStage {
  readonly buf: Float32Array;
  readonly layout: StageLayout;
  readonly burstLane: Uint8Array;
  readonly burstKind: Uint8Array;
  quad(color: number, space: number): number;
  cut(lane: number, color: number, x: number, y: number, size: number, stroke: number, alpha: number): number;
}

export interface Effect {
  ms: number;
  /** Draws hit `k` of the pool, `life[AGE]` of the way through. */
  hit(stage: EffectStage, k: number): void;
  /** Draws what a held note in `lane` gives off, at `life[TIME]` seconds. */
  held(stage: EffectStage, lane: number): void;
}

/** Numbers for the effects. They are handed over here, because doubles passed through a function table would be garbage. */
export const life = new Float64Array(3);
export const AGE = 0;
export const POWER = 1;
export const TIME = 2;

/** Random enough, and the same on every frame. */
const ROWS = 64;
const noise = Float32Array.from({ length: ROWS * 4 }, (_, i) => {
  const v = Math.sin(i * 127.1 + 11.7) * 43758.5453;
  return v - Math.floor(v);
});

const colorOf = (kind: number, lane: number): number => (kind === 0 ? C.Lane + lane : C.Judge + kind);

/** Where it was hit glows for a moment, whatever follows. */
function glow(stage: EffectStage, k: number, seconds: number): void {
  const { buf: b, layout: l } = stage;
  const lane = stage.burstLane[k];
  const left = 1 - life[TIME] / seconds;
  if (left <= 0) return;
  const o = stage.cut(lane, colorOf(stage.burstKind[k], lane), l.left + lane * l.lane + (l.lane - l.noteW) / 2, l.receptor, l.noteW, 0, 0.6 * life[POWER] * left * left);
  b[o + 6] = 24 * l.scale;
  b[o + 7] = 0.8;
}

const RINGS = [3, 3, 2, 1, 0];

/** A ring of the shape of the note, like on water. */
function ring(stage: EffectStage, lane: number, color: number, age: number, power: number): void {
  const { buf: b, layout: l } = stage;
  const left = 1 - age;
  const size = l.noteW * (0.9 + 1.5 * (1 - left * left));
  const o = stage.cut(lane, color, l.left + lane * l.lane + (l.lane - size) / 2, l.receptor, size, (1.5 + 5 * left) * l.scale, power * left * Math.min(1, age * 8));
  b[o + 7] = 0.5;
}

const ripples: Effect = {
  ms: 720,
  hit(stage, k) {
    const lane = stage.burstLane[k];
    const kind = stage.burstKind[k];
    glow(stage, k, 0.18);
    for (let i = 0; i < RINGS[kind]; i++) {
      const age = (life[AGE] - i * 0.17) / 0.66;
      if (age > 0 && age < 1) ring(stage, lane, i === 1 ? C.White : colorOf(kind, lane), age, life[POWER] * (0.95 - 0.22 * i));
    }
  },
  held(stage, lane) {
    for (let i = 0; i < 2; i++) ring(stage, lane, i === 0 ? C.Lane + lane : C.White, (life[TIME] * 1.3 + i / 2) % 1, 0.55);
  },
};

const ROCKETS = [18, 13, 8, 4, 0];

/** One streak of light at `age`, flying at `angle` (0 = up) and sinking at the end. */
function streak(stage: EffectStage, lane: number, color: number, angle: number, far: number, age: number, power: number): void {
  const { buf: b, layout: l } = stage;
  const left = 1 - age;
  const reach = l.lane * far;
  const out = 1 - left * left * left;
  const dx = Math.sin(angle);
  const dy = Math.cos(angle);
  const fall = 0.5 * l.lane * age * age;
  const size = l.lane * (0.1 + 0.62 * left * left * Math.min(1, age * 6)) * (0.4 + 0.6 * far);
  const o = stage.quad(color, Space.Upright);
  // The head leads, the tail shows where it came from.
  b[o] = l.left + (lane + 0.5) * l.lane + dx * (l.noteW * 0.25 + out * reach) - size / 2;
  b[o + 1] = l.receptor - dy * (l.noteW * 0.25 + out * reach) + fall - size / 2;
  b[o + 2] = size;
  b[o + 3] = size;
  b[o + 7] = 0.85;
  b[o + 11] = power * Math.min(1, left * 2.2);
  b[o + 14] = (2 * l.scale) / size;
  b[o + 15] = Math.atan2(dx * (0.2 + 3 * left * left), dy * (0.2 + 3 * left * left) - 0.9 * age);
  b[o + 17] = l.receptor;
  b[o + 19] = Kind.Streak;
}

const fireworks: Effect = {
  ms: 760,
  hit(stage, k) {
    const { buf: b, layout: l } = stage;
    const lane = stage.burstLane[k];
    const kind = stage.burstKind[k];
    const age = life[AGE];
    const count = ROCKETS[kind];
    glow(stage, k, 0.2);
    for (let i = 0; i < count; i++) {
      const row = ((k * 7 + i) % ROWS) * 4;
      // Up and to the sides. Two shells, the inner one in white.
      const angle = (((i + noise[row]) / count) * 2 - 1) * 2.1;
      const inner = i % 3 === 2;
      const far = (inner ? 0.65 : 1.2) + 0.4 * noise[row + 1];
      streak(stage, lane, inner ? C.White : colorOf(kind, lane), angle, far * (0.55 + 0.45 * life[POWER]), age, life[POWER]);
      // What is left of every second one glitters before it goes out.
      const late = (age - 0.45 - 0.25 * noise[row + 2]) / 0.3;
      if (i % 2 === 1 || kind > 1 || late <= 0 || late >= 1) continue;
      const size = 6.5 * l.scale * (1 - Math.abs(2 * late - 1));
      const o = stage.quad(C.White, Space.Upright);
      const reach = l.noteW * 0.25 + l.lane * far * (0.85 + 0.3 * noise[row + 3]);
      b[o] = l.left + (lane + 0.5) * l.lane + Math.sin(angle) * reach - size / 2;
      b[o + 1] = l.receptor - Math.cos(angle) * reach + 0.3 * l.lane - size / 2;
      b[o + 2] = size;
      b[o + 3] = size;
      b[o + 4] = size;
      b[o + 7] = 0.9;
      b[o + 11] = 0.9;
      b[o + 17] = l.receptor;
    }
  },
  held(stage, lane) {
    for (let i = 0; i < 12; i++) {
      const at = life[TIME] * 2 + i / 12;
      const row = ((Math.floor(at) * 5 + i * 11 + lane * 3) % ROWS) * 4;
      streak(stage, lane, i % 2 === 0 ? C.White : C.Lane + lane, (noise[row] - 0.5) * 2.4, 0.8 + 0.7 * noise[row + 1], at % 1, 1);
    }
  },
};

const PETALS = [9, 7, 4, 2, 0];

/** One petal at `age`: thrown up, then it sails down, swaying and turning over. */
function petal(stage: EffectStage, lane: number, color: number, row: number, age: number, power: number): void {
  const { buf: b, layout: l } = stage;
  const slow = 1 - (1 - age) * (1 - age) * (1 - age);
  const side = noise[row] * 2 - 1;
  const turn = noise[row + 2] * 6.28;
  const size = l.lane * (0.2 + 0.1 * noise[row + 3]) * Math.min(1, age * 9);
  const o = stage.quad(color, Space.Upright);
  b[o] = l.left + (lane + 0.5) * l.lane + l.lane * (side * (0.25 + 0.8 * slow) + 0.1 * Math.sin(turn + age * 7)) - size / 2;
  b[o + 1] = l.receptor - l.lane * ((0.35 + 0.95 * noise[row + 1]) * slow - 0.75 * age * age) - size / 2;
  b[o + 2] = size;
  b[o + 3] = size;
  // Petals are pale, but still the color of their lane.
  b[o + 8] = 0.3 * b[o + 8] + 0.7;
  b[o + 9] = 0.3 * b[o + 9] + 0.7 * 0.74;
  b[o + 10] = 0.3 * b[o + 10] + 0.7 * 0.86;
  b[o + 11] = power * Math.min(1, (1 - age) * 3);
  const over = Math.cos(turn * 2 + age * 8);
  b[o + 14] = over < 0 ? Math.min(-0.25, over) : Math.max(0.25, over);
  b[o + 15] = turn + side * age * 5;
  b[o + 17] = l.receptor;
  b[o + 19] = Kind.Petal;
}

const petals: Effect = {
  ms: 950,
  hit(stage, k) {
    const lane = stage.burstLane[k];
    const kind = stage.burstKind[k];
    glow(stage, k, 0.2);
    for (let i = 0; i < PETALS[kind]; i++) petal(stage, lane, colorOf(kind, lane), ((k * 9 + i) % ROWS) * 4, life[AGE], 0.5 + 0.5 * life[POWER]);
  },
  held(stage, lane) {
    for (let i = 0; i < 6; i++) {
      const at = life[TIME] * 1.15 + i / 6;
      petal(stage, lane, C.Lane + lane, ((Math.floor(at) * 7 + i * 13 + lane * 5) % ROWS) * 4, at % 1, 0.9);
    }
  },
};

/** Arcs that leave the edge of the note. They take a new way `steps` times a second. */
function arcs(stage: EffectStage, lane: number, color: number, seed: number, size: number, count: number, alpha: number): void {
  const { buf: b, layout: l } = stage;
  const o = stage.quad(color, Space.Upright);
  b[o] = l.left + (lane + 0.5) * l.lane - size / 2;
  b[o + 1] = l.receptor - size / 2;
  b[o + 2] = size;
  b[o + 3] = size;
  b[o + 7] = 0.9;
  b[o + 11] = alpha;
  b[o + 12] = count;
  b[o + 13] = (0.46 * l.noteW) / (size / 2);
  b[o + 14] = (1.3 * l.scale) / (size / 2);
  b[o + 15] = seed;
  b[o + 17] = l.receptor;
  b[o + 19] = Kind.Arcs;
}

const ARCS = [7, 6, 4, 3, 0];
const ARC_STEPS = 14;

const lightning: Effect = {
  ms: 380,
  hit(stage, k) {
    const { layout: l } = stage;
    const lane = stage.burstLane[k];
    const kind = stage.burstKind[k];
    const left = 1 - life[AGE];
    glow(stage, k, 0.16);
    const size = l.lane * (1.4 + 0.9 * life[POWER]) * (0.8 + 0.2 * (1 - left * left));
    arcs(stage, lane, colorOf(kind, lane), k * 3 + Math.floor(life[TIME] * ARC_STEPS), size, ARCS[kind], life[POWER] * Math.min(1, left * 1.8));
    const ringSize = l.noteW * (1 + 0.25 * (1 - left * left));
    const o = stage.cut(lane, colorOf(kind, lane), l.left + lane * l.lane + (l.lane - ringSize) / 2, l.receptor, ringSize, (1 + 3 * left) * l.scale, life[POWER] * left * left);
    stage.buf[o + 7] = 0.6;
  },
  held(stage, lane) {
    arcs(stage, lane, C.Lane + lane, lane * 17 + (Math.floor(life[TIME] * ARC_STEPS) % 512), 2 * stage.layout.lane, 5, 0.8);
  },
};

/** The sparks are the renderer's own; these are all others. */
export const EFFECT: Readonly<Record<Exclude<EffectId, 'sparks' | 'none'>, Effect>> = { ripples, fireworks, petals, lightning };
