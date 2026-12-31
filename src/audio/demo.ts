import { createRng } from '../analysis/util.ts';

/**
 * "First Light": the built-in song, synthesised from scratch.
 * 36 bars at 128 BPM: intro, build, drop, breakdown, second drop, outro.
 */

const BPM = 128;
const STEP = 60 / BPM / 4;
const BAR = STEP * 16;
const BARS = 36;
const TAIL = 2.4;

const INTRO = 0, BUILD = 4, DROP = 8, BREAK = 16, RISE = 20, DROP2 = 24, OUTRO = 32;

/** A minor; one chord per bar, in eight-bar phrases. Root is a MIDI note for the bass. */
const CHORDS: readonly { root: number; pad: readonly number[]; arp: readonly number[] }[] = [
  { root: 45, pad: [57, 64, 69, 72], arp: [69, 72, 76, 81] }, // Am
  { root: 41, pad: [57, 65, 69, 72], arp: [69, 72, 77, 81] }, // F
  { root: 48, pad: [55, 64, 67, 72], arp: [67, 72, 76, 79] }, // C
  { root: 43, pad: [55, 62, 67, 71], arp: [67, 71, 74, 79] }, // G
  { root: 45, pad: [57, 64, 69, 72], arp: [69, 72, 76, 81] }, // Am
  { root: 41, pad: [57, 65, 69, 72], arp: [69, 72, 77, 81] }, // F
  { root: 50, pad: [57, 62, 65, 74], arp: [69, 74, 77, 81] }, // Dm
  { root: 40, pad: [56, 64, 68, 71], arp: [68, 71, 76, 80] }, // E
];

/** [step, length in steps, MIDI note]; bars rise, answer by falling, then climb to the peak. */
type Phrase = readonly (readonly [number, number, number])[];
const HOOK: readonly Phrase[] = [
  [[0, 3, 69], [3, 3, 72], [6, 2, 76], [8, 4, 81], [12, 2, 79], [14, 2, 76]],
  [[0, 3, 77], [3, 3, 76], [6, 2, 72], [8, 6, 69], [14, 2, 71]],
  [[0, 3, 72], [3, 3, 74], [6, 2, 76], [8, 4, 79], [12, 2, 76], [14, 2, 74]],
  [[0, 3, 74], [3, 3, 71], [6, 2, 67], [8, 6, 71], [14, 2, 67]],
  [[0, 3, 69], [3, 3, 72], [6, 2, 76], [8, 4, 81], [12, 2, 79], [14, 2, 76]],
  [[0, 3, 77], [3, 3, 76], [6, 2, 72], [8, 6, 69], [14, 2, 72]],
  [[0, 3, 77], [3, 3, 79], [6, 2, 81], [8, 4, 84], [12, 2, 83], [14, 2, 81]],
  [[0, 3, 80], [3, 3, 83], [6, 2, 76], [8, 8, 80]],
];

/** The hook at half speed for the breakdown, as long sung notes. */
const SONG: readonly Phrase[] = [
  [[0, 8, 69], [8, 8, 76]],
  [[0, 12, 77], [12, 4, 76]],
  [[0, 8, 72], [8, 8, 79]],
  [[0, 12, 74], [12, 4, 71]],
  [[0, 8, 69], [8, 8, 76]],
  [[0, 12, 81], [12, 4, 79]],
  [[0, 8, 77], [8, 8, 81]],
  [[0, 14, 80]],
];

/** Up, down and folded orders keep the arpeggio moving without clouding the hook. */
const ARP = [0, 1, 2, 3, 2, 1, 2, 3, 0, 2, 1, 3, 2, 3, 1, 2];

const hzOf = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

interface Bus { l: Float32Array; r: Float32Array }

/** Band-limited saws, one table per octave, so high notes do not alias. */
const TABLE = 2048;
let saws: Float32Array[] | null = null;
function sawTables(): Float32Array[] {
  if (saws) return saws;
  saws = [];
  for (let harmonics = 512; harmonics >= 4; harmonics /= 2) {
    const t = new Float32Array(TABLE + 1);
    for (let h = 1; h <= harmonics; h++) {
      // Fading the last harmonics avoids Gibbs ringing.
      const g = Math.cos((0.5 * Math.PI * h) / (harmonics + 1)) ** 2 / h;
      for (let i = 0; i <= TABLE; i++) t[i] += g * Math.sin((2 * Math.PI * h * (i % TABLE)) / TABLE);
    }
    for (let i = 0; i <= TABLE; i++) t[i] *= 0.6;
    saws.push(t);
  }
  return saws;
}

interface Voice {
  at: number;
  length: number;
  midi: number;
  gain: number;
  /** Detuned copies; the first is centred, the rest are spread in pairs. */
  saws: number;
  /** Total detune in semitones. */
  detune: number;
  width: number;
  attack: number;
  /** Exponential decay time; 0 holds the level. */
  decay: number;
  release: number;
  /** Filter cutoff in Hz at rest, and how much the envelope opens it. */
  cutoff: number;
  sweep: number;
  sweepTime: number;
  resonance: number;
  pan?: number;
  sub?: number;
  vibrato?: number;
}

export function renderDemo(sampleRate: number): { left: Float32Array; right: Float32Array; bpm: number } {
  const sr = sampleRate;
  const length = Math.ceil((BARS * BAR + TAIL) * sr);
  const bus = (): Bus => ({ l: new Float32Array(length), r: new Float32Array(length) });
  const drums = bus(), music = bus(), lead = bus(), space = bus();
  const rng = createRng(1281);
  const tables = sawTables();

  const noise = new Float32Array(1 << 16);
  for (let i = 0; i < noise.length; i++) noise[i] = rng() * 2 - 1;

  function play(out: Bus, v: Voice, send = 0): void {
    const start = Math.round(v.at * sr);
    const hold = v.length * sr;
    const total = Math.min(length - start, Math.ceil(hold + v.release * sr));
    const hz = hzOf(v.midi);
    const n = v.saws;
    const phase = new Float64Array(n), inc = new Float64Array(n), gl = new Float64Array(n), gr = new Float64Array(n);
    let table = 0;
    while (table < tables.length - 1 && (512 >> table) * hz > sr * 0.45) table++;
    const wave = tables[table];
    for (let i = 0; i < n; i++) {
      const spread = n === 1 ? 0 : (i / (n - 1)) * 2 - 1;
      phase[i] = rng() * TABLE;
      inc[i] = (hz * 2 ** ((spread * v.detune) / 24) * TABLE) / sr;
      const pan = (v.pan ?? 0) + spread * v.width;
      const g = v.gain / Math.sqrt(n);
      gl[i] = g * Math.cos(((pan + 1) * Math.PI) / 4) * Math.SQRT2;
      gr[i] = g * Math.sin(((pan + 1) * Math.PI) / 4) * Math.SQRT2;
    }
    let l1 = 0, l2 = 0, r1 = 0, r2 = 0, a1 = 0, a2 = 0, a3 = 0, subPhase = 0, env = 0, bend = 1;
    const k = 1 / v.resonance;
    const attack = v.attack * sr;
    for (let i = 0; i < total; i++) {
      if ((i & 31) === 0) {
        const t = i / sr;
        const open = Math.min(1, t / Math.max(1e-4, v.attack)) * Math.exp(-t / v.sweepTime);
        const g = Math.tan(Math.PI * Math.min(0.42, (v.cutoff + v.sweep * open) / sr));
        a1 = 1 / (1 + g * (g + k));
        a2 = g * a1;
        a3 = g * a2;
        bend = v.vibrato ? 1 + v.vibrato * Math.min(1, t / 0.4) * Math.sin(2 * Math.PI * 5.2 * t) : 1;
      }
      env = i < attack ? i / attack : v.decay ? Math.exp(-(i - attack) / (v.decay * sr)) : 1;
      if (i > hold) env *= Math.max(0, 1 - (i - hold) / (v.release * sr)) ** 2;
      let l = 0, r = 0;
      for (let q = 0; q < n; q++) {
        const p = phase[q], at = p | 0;
        const s = wave[at] + (wave[at + 1] - wave[at]) * (p - at);
        l += s * gl[q];
        r += s * gr[q];
        const next = p + inc[q] * bend;
        phase[q] = next >= TABLE ? next - TABLE : next;
      }
      // Zero-delay state-variable low-pass, one per side.
      let v3 = l - l2;
      let v1 = a1 * l1 + a2 * v3;
      let v2 = l2 + a2 * l1 + a3 * v3;
      l1 = 2 * v1 - l1;
      l2 = 2 * v2 - l2;
      l = v2;
      v3 = r - r2;
      v1 = a1 * r1 + a2 * v3;
      v2 = r2 + a2 * r1 + a3 * v3;
      r1 = 2 * v1 - r1;
      r2 = 2 * v2 - r2;
      r = v2;
      if (v.sub) {
        subPhase += (2 * Math.PI * hz) / sr;
        const s = v.sub * v.gain * Math.sin(subPhase);
        l += s;
        r += s;
      }
      l *= env;
      r *= env;
      const j = start + i;
      out.l[j] += l;
      out.r[j] += r;
      if (send) {
        space.l[j] += l * send;
        space.r[j] += r * send;
      }
    }
  }

  function kick(at: number, gain = 1): void {
    const start = Math.round(at * sr);
    let phase = 0;
    for (let i = 0; i < 0.34 * sr && start + i < length; i++) {
      const t = i / sr;
      phase += (2 * Math.PI * (47 + 95 * Math.exp(-t * 26) + 260 * Math.exp(-t * 190))) / sr;
      const body = Math.sin(phase) * Math.exp(-t * 8.5) * Math.min(1, (0.34 - t) * 25);
      const tick = noise[i & 65535] * Math.exp(-t * 650) * 0.35;
      const s = gain * 0.7 * (Math.tanh(1.7 * body) + tick);
      drums.l[start + i] += s;
      drums.r[start + i] += s;
    }
  }

  /** Filtered noise hit; `lo` and `hi` are one-pole corner frequencies. */
  function hit(at: number, gain: number, decay: number, lo: number, hi: number, pan = 0, send = 0): void {
    const start = Math.round(at * sr);
    const offset = Math.floor(rng() * 60000), side = Math.floor(rng() * 60000);
    const a = 1 - Math.exp((-2 * Math.PI * hi) / sr), b = 1 - Math.exp((-2 * Math.PI * lo) / sr);
    const gl = gain * Math.min(1, 1 - pan), gr = gain * Math.min(1, 1 + pan);
    let l1 = 0, l2 = 0, r1 = 0, r2 = 0;
    for (let i = 0; i < decay * 7 * sr && start + i < length; i++) {
      const e = Math.exp(-i / (decay * sr)) * Math.min(1, i / 12);
      const mid = noise[(i + offset) & 65535], wide = noise[(i + side) & 65535] * 0.45;
      l1 += a * (mid + wide - l1);
      l2 += b * (l1 - l2);
      r1 += a * (mid - wide - r1);
      r2 += b * (r1 - r2);
      const l = (l1 - l2) * e * gl, r = (r1 - r2) * e * gr;
      const j = start + i;
      drums.l[j] += l;
      drums.r[j] += r;
      if (send) {
        space.l[j] += l * send;
        space.r[j] += r * send;
      }
    }
  }

  function clap(at: number, gain = 1): void {
    // The early flams sit at the start, so the main hit still lands on the beat.
    hit(at, 0.42 * gain, 0.004, 900, 7000);
    hit(at + 0.009, 0.36 * gain, 0.004, 900, 7000);
    hit(at + 0.018, 0.62 * gain, 0.07, 800, 7500, 0, 0.35);
    const start = Math.round(at * sr);
    for (let i = 0; i < 0.16 * sr && start + i < length; i++) {
      const t = i / sr;
      const s = 0.26 * gain * Math.sin(2 * Math.PI * (185 * t + 1.6 * (1 - Math.exp(-t * 60)))) * Math.exp(-t * 26);
      drums.l[start + i] += s;
      drums.r[start + i] += s;
    }
  }

  const hat = (at: number, gain: number, pan: number) => hit(at, gain * 0.3, 0.018, 7500, 15000, pan);
  const openHat = (at: number, gain: number) => hit(at, gain * 0.27, 0.075, 6500, 14000, 0.12, 0.08);
  const crash = (at: number, gain = 1) => hit(at, 0.34 * gain, 0.55, 3500, 13000, 0, 0.4);

  /** Rising noise and pitch into a drop. */
  function riser(at: number, seconds: number, gain: number): void {
    const start = Math.round(at * sr), n = Math.round(seconds * sr);
    let l1 = 0, l2 = 0, r1 = 0, r2 = 0, phase = 0;
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const a = 1 - Math.exp((-2 * Math.PI * (500 + 9500 * u * u)) / sr);
      const b = a * 0.35;
      l1 += a * (noise[i & 65535] - l1);
      l2 += b * (l1 - l2);
      r1 += a * (noise[(i + 9973) & 65535] - r1);
      r2 += b * (r1 - r2);
      phase += (2 * Math.PI * 220 * 2 ** (u * 2)) / sr;
      const tone = 0.12 * Math.sin(phase);
      // Cut just before the drop: the short gap makes the first kick land harder.
      const e = gain * u * u * Math.min(1, (1 - u) * seconds * 30);
      music.l[start + i] += (l1 - l2 + tone) * e;
      music.r[start + i] += (r1 - r2 + tone) * e;
    }
  }

  const at = (bar: number, step: number) => bar * BAR + step * STEP;
  const kicks: number[] = [];
  const thump = (t: number, gain = 1) => {
    kicks.push(t);
    kick(t, gain);
  };

  for (let bar = 0; bar < BARS; bar++) {
    const chord = CHORDS[bar % 8];
    const dropping = (bar >= DROP && bar < BREAK) || (bar >= DROP2 && bar < OUTRO);
    const second = bar >= DROP2 && bar < OUTRO;
    const building = bar >= BUILD && bar < DROP;
    const rising = bar >= RISE && bar < DROP2;
    const lastBeforeDrop = bar === DROP - 1 || bar === DROP2 - 1;
    /** 0 to 1 through the current lead-in, opening filters on the way. */
    const lift = building ? (bar - BUILD) / 4 : rising ? (bar - RISE) / 4 : 0;

    // Pads: long chords in every part, brighter when they carry the music alone.
    const calm = bar < BUILD || (bar >= BREAK && bar < DROP2);
    for (const [i, midi] of chord.pad.entries()) {
      play(music, {
        at: at(bar, 0), length: BAR * 0.985, midi, gain: dropping ? 0.058 : calm ? 0.105 : 0.08,
        saws: 3, detune: 0.28, width: 0.8, attack: calm ? 0.05 : 0.02, decay: 0, release: 0.35,
        cutoff: dropping ? 2600 : 850 + 1500 * lift + (bar >= BREAK && bar < RISE ? 500 : 0) + 90 * i,
        sweep: 500, sweepTime: 0.5, resonance: 0.8,
      }, 0.3);
    }

    // Arpeggio.
    const arpGain = bar < 2 ? 0.1 : bar < BUILD ? 0.13 : building ? 0.14 : dropping ? (second ? 0.1 : 0.075)
      : rising ? 0.1 + 0.05 * lift : bar >= OUTRO ? 0.13 - 0.02 * (bar - OUTRO) : 0;
    if (arpGain > 0) {
      for (let s = 0; s < 16; s++) {
        if (bar < 2 && s % 2 === 1) continue;
        const midi = chord.arp[ARP[s]] + (second && s % 8 === 6 ? 12 : 0);
        play(music, {
          at: at(bar, s), length: STEP * 0.7, midi, gain: arpGain * (s % 4 === 0 ? 1.15 : s % 2 === 0 ? 1 : 0.8),
          saws: 2, detune: 0.12, width: 0.3, attack: 0.002, decay: 0.09, release: 0.07,
          cutoff: 700 + 1800 * lift + (dropping ? 1500 : 300), sweep: 3200, sweepTime: 0.05, resonance: 1.4,
          pan: s % 2 === 0 ? -0.35 : 0.35,
        }, 0.28);
      }
    }

    // Bass: off the kick, with a pick-up that leads into the next chord.
    if (dropping || building || bar >= OUTRO) {
      const steps: readonly (readonly [number, number, number])[] = dropping
        ? [[0, 2, 0], [2, 2, 0], [4, 1, 0], [6, 2, 12], [8, 2, 0], [10, 2, 0], [12, 1, 0], [13, 1, 0], [14, 2, 12]]
        : [[2, 2, 0], [6, 2, 0], [10, 2, 0], [14, 2, 0]];
      const g = dropping ? 0.3 : building ? 0.17 + 0.05 * lift : 0.22 - 0.03 * (bar - OUTRO);
      for (const [s, len, up] of steps) {
        if (bar === DROP - 1 && s >= 12) continue;
        play(music, {
          at: at(bar, s), length: len * STEP * 0.86, midi: chord.root - 12 + up, gain: g, saws: 2, detune: 0.1, width: 0.12,
          attack: 0.003, decay: 0.5, release: 0.04, cutoff: dropping ? 260 : 170, sweep: dropping ? 1500 : 500,
          sweepTime: 0.09, resonance: 1.2, sub: 0.75,
        });
      }
    }

    // Lead: the hook in both drops, teased in the build, sung slowly in the breakdown.
    if (dropping || building) {
      for (const [s, len, midi] of HOOK[bar % 8]) {
        // The build only quotes the first half of each bar.
        if (building && (s >= 8 || bar % 2 === 1)) continue;
        play(lead, {
          at: at(bar, s), length: len * STEP * 0.88, midi, gain: dropping ? 0.225 : 0.13 + 0.05 * lift,
          saws: dropping ? 7 : 3, detune: 0.36, width: 0.7, attack: 0.004, decay: len >= 4 ? 0 : 0.7, release: 0.09,
          cutoff: dropping ? 4200 : 1300 + 1500 * lift, sweep: 5200, sweepTime: 0.12, resonance: 0.9,
          vibrato: len >= 6 ? 0.004 : 0,
        }, 0.3);
        if (second) {
          play(lead, {
            at: at(bar, s), length: len * STEP * 0.88, midi: midi + 12, gain: 0.06, saws: 3, detune: 0.2, width: 0.9,
            attack: 0.004, decay: len >= 4 ? 0 : 0.4, release: 0.08, cutoff: 6500, sweep: 3000, sweepTime: 0.1, resonance: 0.8,
          }, 0.35);
        }
      }
    }
    if (bar >= BREAK && bar < DROP2) {
      for (const [s, len, midi] of SONG[bar % 8]) {
        play(lead, {
          at: at(bar, s), length: len * STEP * 0.95, midi, gain: 0.23, saws: 3, detune: 0.14, width: 0.45,
          attack: 0.012, decay: 0, release: 0.3, cutoff: 1500 + 900 * lift, sweep: 1800, sweepTime: 0.18,
          resonance: 0.9, vibrato: 0.005,
        }, 0.5);
      }
    }

    // Drums.
    if (dropping) {
      for (let b = 0; b < 4; b++) {
        thump(at(bar, b * 4));
        if (b % 2 === 1) clap(at(bar, b * 4));
        openHat(at(bar, b * 4 + 2), 1);
        for (let s = 0; s < 4; s++) if (second || s % 2 === 0) hat(at(bar, b * 4 + s), s === 0 ? 0.55 : s === 2 ? 0.5 : 0.7, s % 2 ? 0.3 : -0.2);
      }
      if (bar % 8 === 7) for (const s of [13, 14, 15]) clap(at(bar, s), 0.4 + 0.15 * (s - 12));
      else if (bar % 4 === 3) thump(at(bar, 14), 0.8);
    } else if (building) {
      for (let b = 0; b < 4; b++) {
        if (lastBeforeDrop && b === 3) continue;
        thump(at(bar, b * 4), 0.8 + 0.05 * (bar - BUILD));
        hat(at(bar, b * 4 + 2), 0.8, 0.15);
      }
    } else if (bar >= OUTRO) {
      if (bar < OUTRO + 3) for (let b = 0; b < 4; b++) {
        thump(at(bar, b * 4), 0.9);
        openHat(at(bar, b * 4 + 2), 0.8);
        if (bar < OUTRO + 2 && b % 2 === 1) clap(at(bar, b * 4), 0.75);
      }
    } else if (bar >= INTRO + 2 && bar < BUILD) {
      for (let s = 2; s < 16; s += 4) hat(at(bar, s), 0.6, 0.2);
    } else if (rising) {
      for (let b = 0; b < 4; b++) if (!(lastBeforeDrop && b === 3)) thump(at(bar, b * 4), bar < RISE + 2 ? 0.6 : 0.8);
      for (let s = 2; s < 16; s += 4) hat(at(bar, s), 0.7, -0.15);
    }

    // Snare rolls: eighths, then sixteenths, then a one-beat gap before the drop.
    if (bar === DROP - 2 || bar === DROP2 - 2) for (let s = 0; s < 16; s += 2) clap(at(bar, s), 0.28 + 0.014 * s);
    if (lastBeforeDrop) for (let s = 0; s < 12; s++) clap(at(bar, s), 0.4 + 0.03 * s);
  }

  for (const bar of [DROP, BREAK, DROP2, DROP2 + 4, OUTRO]) crash(at(bar, 0), bar === BREAK ? 0.8 : 1);
  riser(at(BUILD + 2, 0), 2 * BAR - 4 * STEP, 0.5);
  riser(at(RISE + 1, 0), 3 * BAR - 4 * STEP, 0.55);

  // Final chord, left to ring.
  for (const midi of [45, 57, 64, 69, 72, 76]) {
    play(lead, {
      at: at(BARS, 0), length: 0.5, midi, gain: 0.12, saws: 3, detune: 0.2, width: 0.7, attack: 0.004, decay: 0.9,
      release: 1.6, cutoff: 1800, sweep: 2500, sweepTime: 0.3, resonance: 0.8,
    }, 0.6);
  }
  thump(at(BARS, 0), 0.9);

  return { ...master(sr, length, drums, music, lead, space, kicks), bpm: BPM };
}

function master(sr: number, length: number, drums: Bus, music: Bus, lead: Bus, space: Bus, kicks: number[]) {
  // Side-chain curve: everything but the drums ducks on each kick.
  const duck = new Float32Array(length).fill(1);
  const recover = Math.round(0.24 * sr);
  for (const t of kicks) {
    const start = Math.round(t * sr);
    for (let i = 0; i < recover && start + i < length; i++) {
      const u = i / recover;
      duck[start + i] = Math.min(duck[start + i], u * u * (3 - 2 * u));
    }
  }

  const wetL = new Float32Array(length), wetR = new Float32Array(length);
  // Ping-pong delay on dotted eighths feeds the reverb as well.
  const lag = Math.round(3 * STEP * sr);
  let toneL = 0, toneR = 0;
  for (let i = 0; i < length; i++) {
    const inL = lead.l[i] * 0.3, inR = lead.r[i] * 0.3;
    if (i >= lag) {
      toneL += 0.35 * (wetR[i - lag] * 0.42 + inputAt(lead.l, i - lag) * 0.3 - toneL);
      toneR += 0.35 * (wetL[i - lag] * 0.42 + inputAt(lead.r, i - lag) * 0.06 - toneR);
    }
    wetL[i] = toneL;
    wetR[i] = toneR;
    space.l[i] += inL * 0.2 + toneL * 0.3;
    space.r[i] += inR * 0.2 + toneR * 0.3;
  }
  reverb(space, sr);

  const left = new Float32Array(length), right = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const d = duck[i];
    const deep = 0.22 + 0.78 * d, soft = 0.5 + 0.5 * d;
    left[i] = drums.l[i] + music.l[i] * deep + (lead.l[i] + wetL[i]) * soft + space.l[i] * deep;
    right[i] = drums.r[i] + music.r[i] * deep + (lead.r[i] + wetR[i]) * soft + space.r[i] * deep;
  }
  limit(left, right, sr);
  return { left, right };
}

const inputAt = (x: Float32Array, i: number) => (i >= 0 ? x[i] : 0);

/** Four-line feedback delay network with damping, replacing the send bus by its reverb. */
function reverb(bus: Bus, sr: number): void {
  const sizes = [0.0297, 0.0371, 0.0411, 0.0437].map((s) => Math.round(s * 1.35 * sr));
  const lines = sizes.map((n) => new Float32Array(n));
  const at = [0, 0, 0, 0], damp = [0, 0, 0, 0];
  const seconds = 1.9;
  const gains = sizes.map((n) => 10 ** ((-3 * n) / (seconds * sr)));
  const pre = Math.round(0.018 * sr);
  const inL = bus.l.slice(), inR = bus.r.slice();
  let hpL = 0, hpR = 0;
  const cut = 1 - Math.exp((-2 * Math.PI * 220) / sr);
  const [a, b, c, d] = lines;
  for (let i = 0; i < inL.length; i++) {
    const l = i >= pre ? inL[i - pre] : 0, r = i >= pre ? inR[i - pre] : 0;
    // Low end stays out of the reverb to keep kick and bass tight.
    hpL += cut * (l - hpL);
    hpR += cut * (r - hpR);
    const xl = l - hpL, xr = r - hpR;
    const o0 = a[at[0]], o1 = b[at[1]], o2 = c[at[2]], o3 = d[at[3]];
    damp[0] += 0.55 * (o0 * gains[0] - damp[0]);
    damp[1] += 0.55 * (o1 * gains[1] - damp[1]);
    damp[2] += 0.55 * (o2 * gains[2] - damp[2]);
    damp[3] += 0.55 * (o3 * gains[3] - damp[3]);
    const s = 0.5 * (damp[0] + damp[1] + damp[2] + damp[3]);
    a[at[0]] = xl + s - damp[0];
    b[at[1]] = xr + s - damp[1];
    c[at[2]] = xl * 0.7 - (s - damp[2]);
    d[at[3]] = xr * 0.7 - (s - damp[3]);
    for (let q = 0; q < 4; q++) if (++at[q] === sizes[q]) at[q] = 0;
    bus.l[i] = 0.5 * (o0 + o2);
    bus.r[i] = 0.5 * (o1 + o3);
  }
}

/** Drive into a look-ahead limiter; the ceiling holds without audible pumping. */
function limit(left: Float32Array, right: Float32Array, sr: number): void {
  const n = left.length;
  const drive = 1.15, ceiling = 0.93;
  const look = Math.round(0.004 * sr);
  const fall = Math.exp(-1 / (0.09 * sr));
  const peak = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    left[i] *= drive;
    right[i] *= drive;
    peak[i] = Math.max(Math.abs(left[i]), Math.abs(right[i]));
  }
  // Backward pass spreads each peak over the look-ahead, forward pass releases slowly.
  const rise = Math.exp(-3 / look);
  for (let i = n - 2; i >= 0; i--) peak[i] = Math.max(peak[i], peak[i + 1] * rise);
  let env = 0;
  for (let i = 0; i < n; i++) {
    env = Math.max(peak[i], env * fall);
    const g = env > ceiling ? ceiling / env : 1;
    left[i] *= g;
    right[i] *= g;
  }
  const fade = Math.round(0.6 * sr);
  for (let i = 0; i < fade; i++) {
    const g = i / fade;
    left[n - 1 - i] *= g;
    right[n - 1 - i] *= g;
  }
}
