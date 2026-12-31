export type Rng = () => number;

/** mulberry32 */
export function createRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a over a coarse 8-bit view of the signal, so equal audio always charts the same way. */
export function hashAudio(x: Float32Array): number {
  let h = 0x811c9dc5 ^ x.length;
  const step = Math.max(1, Math.floor(x.length / 20000));
  for (let i = 0; i < x.length; i += step) {
    h ^= Math.round(x[i] * 127) & 255;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

/** Percentile (0 to 1) of an unsorted array; 0 when empty. */
export function percentile(values: ArrayLike<number>, p: number): number {
  if (values.length === 0) return 0;
  const sorted = Float64Array.from(values).sort();
  const at = clamp(p, 0, 1) * (sorted.length - 1);
  const i = Math.floor(at);
  return i + 1 < sorted.length ? sorted[i] + (sorted[i + 1] - sorted[i]) * (at - i) : sorted[i];
}

/** Index of the last element <= x in a sorted array, or -1. */
export function lastAtOrBefore(sorted: ArrayLike<number>, x: number): number {
  let lo = 0, hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** Windowed-sinc resampler with the cutoff at the lower of the two Nyquist rates. */
export function resample(x: Float32Array, from: number, to: number): Float32Array {
  if (from === to) return x;
  const ratio = to / from;
  const cutoff = Math.min(1, ratio) * 0.94;
  const reach = Math.ceil(8 / cutoff);
  const phases = 64;
  const width = 2 * reach;
  const table = new Float32Array((phases + 1) * width);
  for (let p = 0; p <= phases; p++) {
    let sum = 0;
    for (let k = 0; k < width; k++) {
      const d = k - reach + 1 - p / phases;
      const u = d * cutoff;
      const sinc = Math.abs(u) < 1e-9 ? 1 : Math.sin(Math.PI * u) / (Math.PI * u);
      const win = Math.abs(d) >= reach ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * d) / reach);
      const v = sinc * win;
      table[p * width + k] = v;
      sum += v;
    }
    for (let k = 0; k < width; k++) table[p * width + k] /= sum;
  }
  const out = new Float32Array(Math.max(0, Math.floor(x.length * ratio)));
  for (let i = 0; i < out.length; i++) {
    const at = i / ratio;
    const base = Math.floor(at);
    const row = Math.round((at - base) * phases) * width;
    let sum = 0;
    const first = base - reach + 1;
    for (let k = Math.max(0, -first); k < width && first + k < x.length; k++) sum += x[first + k] * table[row + k];
    out[i] = sum;
  }
  return out;
}
