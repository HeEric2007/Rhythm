import type { HitSoundId, Judgement } from '../types.ts';
import type { AudioEngine } from './engine.ts';
import { ownSound, type Samples } from './ownsound.ts';
import { renderBell, renderClap, renderDrum, renderSoft, type RenderSound } from './soundpacks.ts';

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

const PACKS: Record<Exclude<HitSoundId, 'own' | 'off'>, RenderSound> = {
  tick: renderTick, clap: renderClap, drum: renderDrum, bell: renderBell, soft: renderSoft,
};
/** Buffers belong to no context, so a song starts with what the one before it has made. */
const banks = new Map<string | Samples, AudioBuffer[]>();

export class HitSounds {
  private readonly ctx: AudioContext;
  /** One buffer per level and lane; empty = silence. */
  private bank: AudioBuffer[] = [];
  private pack: HitSoundId = 'tick';
  private readonly breakSound: AudioBuffer;
  private readonly outputs: AudioNode[] = [];
  private readonly centre: AudioNode;
  enabled = true;
  /** Resolves when the chosen sound is loaded. */
  readonly ready: Promise<void>;

  constructor(engine: AudioEngine, pack: HitSoundId = 'tick') {
    const ctx = engine.context;
    this.ctx = ctx;
    this.centre = engine.effects;
    this.ready = this.setPack(pack);
    this.breakSound = this.toBuffer([renderBreak(ctx.sampleRate)], ctx.sampleRate);
    for (const pan of LANE_PAN) {
      const node = ctx.createStereoPanner();
      node.pan.value = pan;
      node.connect(engine.effects);
      this.outputs.push(node);
    }
  }

  /** The player's own sound has to be read first; until then, and if there is none, it is a tick. */
  async setPack(pack: HitSoundId): Promise<void> {
    this.pack = pack;
    if (pack === 'off') this.bank = [];
    else if (pack !== 'own') this.bank = this.synthesize(pack);
    else {
      if (!this.bank.length) this.bank = this.synthesize('tick');
      const sound = await ownSound();
      if (this.pack === 'own') this.bank = sound ? this.levels(sound) : this.synthesize('tick');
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
    if (this.pack !== 'off') this.start(this.breakSound, this.centre, 0);
  }

  destroy(): void {
    this.enabled = false;
    for (const node of this.outputs) node.disconnect();
  }

  private synthesize(pack: keyof typeof PACKS): AudioBuffer[] {
    const { sampleRate } = this.ctx;
    const key = `${pack} ${sampleRate}`;
    let bank = banks.get(key);
    if (!bank) banks.set(key, (bank = LEVELS.flatMap((level) => LANE_PITCH.map((pitch) => this.toBuffer([PACKS[pack](sampleRate, pitch, level)], sampleRate)))));
    return bank;
  }

  /** The player's own sound keeps its pitch in every lane. */
  private levels(sound: Samples): AudioBuffer[] {
    let bank = banks.get(sound);
    if (!bank) {
      bank = LEVELS.flatMap((level) => {
        const buffer = this.toBuffer(sound.channels.map((c) => c.map((v) => v * level)), sound.rate);
        return LANE_PAN.map(() => buffer);
      });
      banks.set(sound, bank);
    }
    return bank;
  }

  private start(buffer: AudioBuffer | undefined, output: AudioNode, when: number): void {
    // Started while suspended, sounds would pile up and all play on resume.
    if (!buffer || !this.enabled || this.ctx.state !== 'running') return;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(output);
    src.start(when);
  }

  private toBuffer(channels: Float32Array<ArrayBuffer>[], rate: number): AudioBuffer {
    const buffer = this.ctx.createBuffer(channels.length, channels[0].length, rate);
    channels.forEach((samples, i) => buffer.copyToChannel(samples, i));
    return buffer;
  }
}
