import { RealFFT, hann } from './fft.ts';
import { ANALYSIS_RATE, detectOnsets, extractFeatures, type Onset } from './onsets.ts';
import { clamp, percentile } from './util.ts';

const WINDOW = 1024, HOP = 256;
/** Frames (odd) over which a tone stays the same: a fifth of a second. */
const LONG = 17;
/** Bins (odd) over which a hit is the same: about 400 Hz. */
const WIDE = 19;
/** Kicks are narrow, so below this they are told from the bass only by how short they are. */
const DEEP = Math.round((190 * WINDOW) / ANALYSIS_RATE);
/** How much clearer than a tone a hit has to be. */
const MARGIN = 2;

/**
 * Only what is struck. In a spectrogram a tone is a line along time and a hit is a line across all frequencies, so
 * the median along each direction keeps one of them and wipes out the other (Fitzgerald, 2010).
 */
export function drumsOf(x: Float32Array, onProgress?: (ratio: number) => void): Float32Array {
  const fft = new RealFFT(WINDOW), bins = fft.bins;
  const win = hann(WINDOW);
  const out = new Float32Array(x.length);
  const frames = Math.ceil((x.length + WINDOW) / HOP);
  const ahead = LONG >> 1;
  /** The last LONG spectra, and their magnitudes. */
  const spectra = Array.from({ length: LONG }, () => new Float32Array(WINDOW));
  const mags = Array.from({ length: LONG }, () => new Float32Array(bins));
  const along = Array.from({ length: bins }, () => new Median(LONG));
  const across = new Median(WIDE);
  const hit = new Float32Array(bins);
  // Hann twice, a quarter apart.
  const scale = 1 / 1.5;

  for (let i = 0; i < frames + ahead; i++) {
    const buf = spectra[i % LONG], mag = mags[i % LONG];
    const start = i * HOP - WINDOW + HOP;
    for (let k = 0; k < WINDOW; k++) {
      const at = start + k;
      buf[k] = at >= 0 && at < x.length ? x[at] * win[k] : 0;
    }
    fft.forward(buf);
    for (let k = 0; k < bins; k++) {
      const old = mag[k];
      mag[k] = k === 0 ? Math.abs(buf[0]) : k === bins - 1 ? Math.abs(buf[1]) : Math.hypot(buf[2 * k], buf[2 * k + 1]);
      along[k].swap(old, mag[k]);
    }
    const now = i - ahead;
    if (now < 0) continue;

    const m = mags[now % LONG], s = spectra[now % LONG];
    across.clear();
    for (let k = 0; k < bins + (WIDE >> 1); k++) {
      across.swap(k >= WIDE ? m[k - WIDE] : 0, k < bins ? m[k] : 0);
      if (k >= WIDE >> 1) hit[k - (WIDE >> 1)] = across.value;
    }
    for (let k = 0; k < bins; k++) {
      const p = k < DEEP ? m[k] : hit[k], h = MARGIN * along[k].value;
      const gain = (p * p) / (p * p + h * h + 1e-12);
      if (k === 0) s[0] *= gain;
      else if (k === bins - 1) s[1] *= gain;
      else { s[2 * k] *= gain; s[2 * k + 1] *= gain; }
    }
    fft.inverse(s);
    const from = now * HOP - WINDOW + HOP;
    for (let k = Math.max(0, -from); k < WINDOW && from + k < x.length; k++) out[from + k] += s[k] * win[k] * scale;
    if (onProgress && (now & 1023) === 0) onProgress(now / frames);
  }
  return out;
}

/** The middle one of the last `size` values, which start as zeros. */
class Median {
  private readonly sorted: Float32Array;
  constructor(size: number) {
    this.sorted = new Float32Array(size);
  }
  get value(): number {
    return this.sorted[this.sorted.length >> 1];
  }
  clear(): void {
    this.sorted.fill(0);
  }
  /** `old` has to be one of them. */
  swap(old: number, next: number): void {
    const { sorted } = this, last = sorted.length - 1;
    let i = 0;
    while (i < last && sorted[i] !== old) i++;
    while (i < last && sorted[i + 1] < next) { sorted[i] = sorted[i + 1]; i++; }
    while (i > 0 && sorted[i - 1] > next) { sorted[i] = sorted[i - 1]; i--; }
    sorted[i] = next;
  }
}

/** Borders between the parts of the spectrum a drum kit is told apart by, Hz. */
const PARTS = [30, 160, 1000, 5000, 10500];
/** Hits are looked at from a little before they start. */
const LEAD = 180;
const LEAST = 0.3;
/** Drums have no note, but the hands may still move with the kit from deep to bright. */
const KICK = 42, TOM = 52, SNARE = 62, HAT = 74;

/**
 * Kicks, snares, toms and hi-hats as onsets. What the separation leaves of a voice or a bass can still look like a
 * small hit, so each one also has to be a drum by its sound: deep and short, or noise. That leaves the consonants:
 * `opens` are the moments (seconds) where a singer opens a vowel, and a t or an s right before is quieter than the kit.
 */
export function drumHits(mono: Float32Array, opens: number[], onProgress?: (ratio: number) => void): Onset[] {
  const drums = drumsOf(mono, (r) => onProgress?.(r * 0.6));
  const onsets = detectOnsets(drums, extractFeatures(drums, (r) => onProgress?.(0.6 + r * 0.3)));
  const fft = new RealFFT(WINDOW), win = hann(WINDOW), buf = new Float32Array(WINDOW), power = new Float32Array(fft.bins);
  const binOf = (hz: number) => Math.round((hz * WINDOW) / ANALYSIS_RATE);
  const look = (x: Float32Array, from: number): number[] => {
    for (let k = 0; k < WINDOW; k++) buf[k] = (x[from + k] ?? 0) * win[k];
    fft.power(buf, power);
    return PARTS.slice(1).map((end, p) => {
      let sum = 1e-9;
      for (let k = binOf(PARTS[p]); k < binOf(end); k++) sum += power[k];
      return sum;
    });
  };
  /** 1 for noise, 0 for a tone. */
  const flatness = (): number => {
    let log = 0, sum = 0, n = 0;
    for (let k = binOf(300); k < binOf(4000); k++, n++) { log += Math.log(power[k] + 1e-9); sum += power[k]; }
    return Math.exp(log / n) / (sum / n + 1e-9);
  };

  const hits = onsets.flatMap((o) => {
    const from = Math.round(o.time * ANALYSIS_RATE) - LEAD;
    const all = look(mono, from), own = look(drums, from);
    const noise = flatness();
    /** How much of each part was struck. */
    const [deep, body, , air] = own.map((v, p) => Math.min(1, v / all[p]));
    const weight = own[0] / all.reduce((a, b) => a + b);
    const kick = ramp(deep, 0.2, 0.5) * ramp(o.low, 0.1, 0.6) * ramp(weight, 0.02, 0.1);
    const tom = ramp(body, 0.25, 0.55) * ramp(o.mid, 0.1, 0.6);
    const snare = ramp(noise, 0.12, 0.27) * ramp(o.mid, 0.2, 0.7);
    const hat = ramp(air, 0.25, 0.55) * ramp(o.high, 0.1, 0.6);
    const sure = Math.max(kick, tom, snare, hat);
    if (sure < LEAST) return [];
    const pitch = Math.max(kick, tom) >= Math.max(snare, hat) ? (kick >= tom ? KICK : TOM) : snare >= 0.8 * hat ? SNARE : HAT;
    const onset: Onset = { ...o, strength: o.strength * (0.4 + 0.6 * sure), pitch, tonal: 0.5, sustain: 0 };
    return [{ onset, level: 10 * Math.log10(own[2] + own[3]) }];
  });

  let next = 0;
  const spoken = hits.map(({ onset: { time } }) => {
    while (next < opens.length && opens[next] < time - 0.025) next++;
    return next < opens.length && opens[next] < time + 0.13;
  });
  /** How loud the kit is where nobody starts a syllable. */
  const usual = new Map<number, number>();
  for (const pitch of [SNARE, HAT]) {
    const kit = hits.filter((h, k) => !spoken[k] && h.onset.pitch === pitch).map((h) => h.level);
    usual.set(pitch, kit.length >= 8 ? percentile(kit, 0.5) - 4 : Infinity);
  }
  return hits.filter(({ onset, level }, i) => !spoken[i] || level > (usual.get(onset.pitch) ?? -Infinity)).map((h) => h.onset);
}

const ramp = (x: number, from: number, to: number) => clamp((x - from) / (to - from), 0, 1);
