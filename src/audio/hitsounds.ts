import type { Judgement } from '../types.ts';
import type { AudioEngine } from './engine.ts';

/** Slight rise from left to right: enough to tell lanes apart, no melody. */
const LANE_PITCH = [1, 1.05, 1.1, 1.155];
const LANE_PAN = [-0.18, -0.06, 0.06, 0.18];
/** Louder when tighter; the last entry is the softer tick for a finished hold. */
const LEVELS = [1, 0.9, 0.72, 0.55, 0.38];
const TAIL = 4;

/** A tight tick: filtered noise for the attack, a damped tone for the body. */
export function renderTick(sampleRate: number, pitch: number, level: number): Float32Array<ArrayBuffer> {
  const n = Math.ceil(sampleRate * 0.055);
  const out = new Float32Array(n);
  const w = (2 * Math.PI) / sampleRate;
  let seed = 0x2f6e2b1;
  let low = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    const white = seed / 2147483648;
    low += (white - low) * 0.45;
    const attack = Math.min(1, t / 0.0006);
    const tail = Math.min(1, (n - 1 - i) / (sampleRate * 0.004));
    const noise = (white - low) * Math.exp(-t / 0.0028) * 0.55;
    const body = Math.sin(w * 1150 * pitch * i) * Math.exp(-t / 0.0085) * 0.6;
    const air = Math.sin(w * 2730 * pitch * i) * Math.exp(-t / 0.0045) * 0.2;
    out[i] = (noise + body + air) * attack * tail * level * 0.7;
  }
  return out;
}

/** A soft falling thud for a lost combo. */
export function renderBreak(sampleRate: number): Float32Array<ArrayBuffer> {
  const n = Math.ceil(sampleRate * 0.22);
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    phase += (2 * Math.PI * (95 + 130 * Math.exp(-t / 0.05))) / sampleRate;
    const env = Math.min(1, t / 0.005) * Math.exp(-t / 0.06) * Math.min(1, (n - 1 - i) / (sampleRate * 0.01));
    out[i] = Math.sin(phase) * env * 0.5;
  }
  return out;
}

export class HitSounds {
  private readonly ctx: AudioContext;
  private readonly bank: AudioBuffer[] = [];
  private readonly breakSound: AudioBuffer;
  private readonly outputs: AudioNode[] = [];
  private readonly centre: AudioNode;
  enabled = true;

  constructor(engine: AudioEngine) {
    const ctx = engine.context;
    this.ctx = ctx;
    this.centre = engine.effects;
    for (const level of LEVELS) {
      for (const pitch of LANE_PITCH) this.bank.push(this.toBuffer(renderTick(ctx.sampleRate, pitch, level)));
    }
    this.breakSound = this.toBuffer(renderBreak(ctx.sampleRate));
    for (const pan of LANE_PAN) {
      const node = ctx.createStereoPanner();
      node.pan.value = pan;
      node.connect(engine.effects);
      this.outputs.push(node);
    }
  }

  /** `when` is context time in seconds; 0 = now. Misses are silent. */
  hit(lane: number, judgement: Judgement, when = 0): void {
    if (judgement < 4) this.start(this.bank[judgement * 4 + lane], this.outputs[lane], when);
  }

  tail(lane: number, when = 0): void {
    this.start(this.bank[TAIL * 4 + lane], this.outputs[lane], when);
  }

  comboBreak(): void {
    this.start(this.breakSound, this.centre, 0);
  }

  destroy(): void {
    this.enabled = false;
    for (const node of this.outputs) node.disconnect();
  }

  private start(buffer: AudioBuffer, output: AudioNode, when: number): void {
    // Started while suspended, sounds would pile up and all play on resume.
    if (!this.enabled || this.ctx.state !== 'running') return;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(output);
    src.start(when);
  }

  private toBuffer(samples: Float32Array<ArrayBuffer>): AudioBuffer {
    const buffer = this.ctx.createBuffer(1, samples.length, this.ctx.sampleRate);
    buffer.copyToChannel(samples, 0);
    return buffer;
  }
}
