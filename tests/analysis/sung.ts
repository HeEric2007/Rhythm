import { createRng } from '../../src/analysis/util.ts';
import { SR, kick, noise, tone } from './synth.ts';

/** Centre frequencies of the first three formants, Hz: a, e, i, o, u. */
const VOWELS = [[800, 1150, 2900], [420, 1950, 2600], [300, 2250, 3000], [460, 820, 2830], [330, 700, 2530]];
const WIDTHS = [90, 120, 190], LEVELS = [1, 0.6, 0.35];

/** How a syllable begins: a plosive, a hiss, a hummed l or m, or only another vowel and pitch. */
const STARTS = ['stop', 'hiss', 'hum', 'glide'] as const;
type Start = (typeof STARTS)[number];

export interface Syllable {
  /** Seconds; where the vowel opens. */
  t: number;
  end: number;
  midi: number;
  vowel: number;
  start: Start;
}

/** A line in the voice range with vibrato, slides, vowels and consonants, like a singer's and with known times. */
export function sing(out: Float32Array, line: Syllable[], gain: number, rng: () => number): void {
  const BLOCK = 32, HARMONICS = 28;
  const phase = new Float64Array(HARMONICS + 1);
  const level = new Float64Array(HARMONICS + 1);
  let midi = line[0].midi, at = 0, drift = 0;
  const shape = [...VOWELS[line[0].vowel]];
  for (let s = Math.floor((line[0].t - 0.1) * SR); s < (line[line.length - 1].end + 0.1) * SR; s += BLOCK) {
    const t = s / SR;
    while (at + 1 < line.length && t >= line[at + 1].t - 0.03) at++;
    const now = line[at], next = line[at + 1];
    const inside = t - now.t;
    drift += 0.02 * (rng() - 0.5) - 0.01 * drift;
    const wobble = inside > 0.18 ? 0.35 * Math.min(1, (inside - 0.18) / 0.2) * Math.sin(2 * Math.PI * 5.6 * t) : 0;
    midi += (now.midi - midi) * (1 - Math.exp(-BLOCK / SR / 0.014));
    for (let f = 0; f < 3; f++) shape[f] += (VOWELS[now.vowel][f] - shape[f]) * (1 - Math.exp(-BLOCK / SR / 0.012));
    const hz = 440 * 2 ** ((midi + wobble + drift * 4 - 69) / 12);
    const target = loudness(t, now, next);
    for (let h = 1; h <= HARMONICS; h++) {
      const f = h * hz;
      let g = 0.02;
      for (let k = 0; k < 3; k++) g += LEVELS[k] / (1 + ((f - shape[k]) / WIDTHS[k]) ** 2);
      const goal = f > 7000 ? 0 : (gain * target * g) / h ** 0.7;
      const step = (goal - level[h]) / BLOCK, turn = (2 * Math.PI * f) / SR;
      for (let i = 0; i < BLOCK; i++) {
        level[h] += step;
        phase[h] += turn;
        if (s + i >= 0 && s + i < out.length) out[s + i] += level[h] * Math.sin(phase[h]);
      }
    }
  }
  for (const y of line) {
    if (y.start === 'stop') noise(out, y.t - 0.006, gain * 0.35, 0.005, rng, true);
    if (y.start === 'hiss') for (let u = 0.09; u > 0.01; u -= 0.01) noise(out, y.t - u, gain * 0.05, 0.01, rng, true);
  }
}

function loudness(t: number, now: Syllable, next: Syllable | undefined): number {
  const inside = t - now.t;
  const rise = now.start === 'glide' ? 0.03 : now.start === 'hum' ? 0.025 : 0.008;
  let v = inside < 0 ? 0 : Math.min(1, inside / rise);
  if (now.start === 'hum' && inside > -0.06) v = Math.max(v, 0.2);
  // Sung to the next syllable without a pause where there is none in the line.
  if (next && next.t - now.end < 0.02) {
    const before = next.t - t;
    if (next.start === 'stop') v *= before < 0.05 ? 0 : 1;
    if (next.start === 'hiss') v *= before < 0.09 ? 0 : 1;
    if (next.start === 'hum') v *= before < 0.06 ? 0.2 : 1;
    if (now.start === 'glide' && inside < 0.02) v = Math.max(v, 0.8);
  } else v *= Math.max(0, Math.min(1, (now.end - t) / 0.04));
  return v;
}

export interface SongOptions {
  bpm?: number;
  seconds?: number;
  voice?: number;
  drums?: number;
  /** Hi-hats in eighths, along with the bass. */
  hats?: boolean;
  bass?: number;
  pads?: number;
  /** An instrument in the middle that plays a melody, without anything of a voice. */
  lead?: number;
  /** Which bars (from 0) are sung. */
  sung?: (bar: number) => boolean;
  drummed?: (bar: number) => boolean;
  /** Standard deviation of the singer's timing, seconds. */
  loose?: number;
  seed?: number;
  /** Everything in the middle, as in an old recording. */
  mono?: boolean;
}

export interface Song {
  left: Float32Array;
  right: Float32Array;
  syllables: Syllable[];
  hits: { t: number; kind: 'kick' | 'snare' | 'hat' }[];
  /** Seconds. */
  offset: number;
  beat: number;
}

/** Beats of the bar where syllables start: mostly between the drums, which play eighths. */
const LINES = [
  [0.25, 0.75, 1.25, 2, 2.75, 3.25], [0.5, 1.25, 1.75, 2.25], [0.25, 1, 1.75, 2.25, 2.75, 3.5], [0.75, 1.5, 2.25],
];
const SCALE = [57, 60, 62, 64, 65, 67, 69, 72];

export function song(o: SongOptions = {}): Song {
  const { bpm = 112, seconds = 48, voice = 0.5, drums = 1, bass = 0.16, pads = 0.06, lead = 0, loose = 0.008, seed = 5 } = o;
  const sung = o.sung ?? (() => true), drummed = o.drummed ?? (() => true);
  const rng = createRng(seed);
  const length = Math.round(seconds * SR);
  const middle = new Float32Array(length), left = new Float32Array(length), right = new Float32Array(length);
  const beat = 60 / bpm, offset = 0.35;
  const syllables: Syllable[] = [], hits: Song['hits'] = [];
  const bars = Math.floor((seconds - offset - 0.5) / (4 * beat));
  for (let bar = 0; bar < bars; bar++) {
    const from = offset + bar * 4 * beat;
    const root = [33, 29, 36, 31][bar % 4];
    for (let b = 0; b < 8; b++) if (bass) tone(middle, from + (b * beat) / 2, beat * 0.46, root, bass, 0.5);
    [0, 4, 7].forEach((third, i) => {
      if (pads) tone(i % 2 ? left : right, from, 4 * beat - 0.02, root + 24 + third, pads);
      if (pads) tone(i % 2 ? right : left, from, 4 * beat - 0.02, root + 24 + third, pads * 0.25);
    });
    if (lead) for (let b = 0; b < 8; b++) tone(middle, from + (b * beat) / 2, beat * 0.4, SCALE[(bar * 3 + b * 5) % 8] + 12, lead, 0.3);
    if (drums && drummed(bar)) {
      for (let b = 0; b < 4; b++) {
        const t = from + b * beat;
        if (b % 2 === 0) { kick(middle, t, drums * 0.8); hits.push({ t, kind: 'kick' }); }
        else { noise(middle, t, drums * 0.28, 0.045, rng); tone(middle, t, 0.09, 55, drums * 0.12, 0.03); hits.push({ t, kind: 'snare' }); }
        for (const half of o.hats === false ? [] : [0, 0.5]) {
          noise(right, t + half * beat, drums * 0.1, 0.014, rng, true);
          noise(left, t + half * beat, drums * 0.06, 0.014, rng, true);
          hits.push({ t: t + half * beat, kind: 'hat' });
        }
        if (bar % 2 && b === 2) { kick(middle, t + 0.75 * beat, drums * 0.7); hits.push({ t: t + 0.75 * beat, kind: 'kick' }); }
      }
    }
    if (voice && sung(bar)) {
      const line = LINES[Math.floor(rng() * LINES.length)];
      line.forEach((b, i) => {
        const late = loose * Math.sqrt(-2 * Math.log(1 - rng())) * Math.cos(2 * Math.PI * rng());
        const last = i === line.length - 1;
        syllables.push({
          t: from + b * beat + late, end: from + (last ? b + 1 : line[i + 1]) * beat,
          midi: SCALE[Math.floor(rng() * SCALE.length)], vowel: Math.floor(rng() * 5),
          start: i === 0 ? 'stop' : STARTS[Math.floor(rng() * 4)],
        });
      });
    }
  }
  for (let i = 0; i + 1 < syllables.length; i++) {
    const a = syllables[i], b = syllables[i + 1];
    if (Math.abs(a.end - b.t) < 0.06) a.end = b.t;
    // A glide to the same note and vowel would be one syllable.
    if (b.start === 'glide' && b.vowel === a.vowel) b.vowel = (b.vowel + 1) % 5;
  }
  if (voice && syllables.length) sing(middle, syllables, voice, rng);
  for (let i = 0; i < length; i++) {
    left[i] = Math.tanh(0.7 * (left[i] + middle[i]));
    right[i] = Math.tanh(0.7 * (right[i] + middle[i]));
    if (o.mono) left[i] = right[i] = (left[i] + right[i]) / 2;
  }
  return { left, right, syllables, hits, offset, beat };
}

/** Each truth is matched with one finding at most. */
export function score(found: number[], truth: number[], within: number): { precision: number; recall: number; off: number } {
  const a = [...found].sort((x, y) => x - y), b = [...new Set(truth)].sort((x, y) => x - y);
  const errors: number[] = [];
  for (let i = 0, k = 0; i < a.length && k < b.length;) {
    const d = a[i] - b[k];
    if (Math.abs(d) <= within) { errors.push(Math.abs(d)); i++; k++; }
    else if (d < 0) i++;
    else k++;
  }
  errors.sort((x, y) => x - y);
  return { precision: errors.length / Math.max(1, a.length), recall: errors.length / Math.max(1, b.length), off: errors[errors.length >> 1] ?? 0 };
}
