/** In-place radix-2 FFT for real input. Tables are built once; transforms never allocate. */
export class RealFFT {
  readonly size: number;
  /** Number of spectrum bins, size / 2 + 1. */
  readonly bins: number;
  private readonly rev: Uint32Array;
  private readonly cos: Float32Array;
  private readonly sin: Float32Array;

  constructor(size: number) {
    if (size < 4 || (size & (size - 1)) !== 0) throw new Error('FFT size must be a power of two >= 4');
    this.size = size;
    this.bins = size / 2 + 1;
    const half = size / 2;
    this.rev = new Uint32Array(half);
    const bits = Math.log2(half);
    for (let i = 0; i < half; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      this.rev[i] = r;
    }
    this.cos = new Float32Array(half);
    this.sin = new Float32Array(half);
    for (let i = 0; i < half; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / size);
      this.sin[i] = Math.sin((2 * Math.PI * i) / size);
    }
  }

  /**
   * Overwrites `x` (length `size`) with its spectrum, packed as
   * [re(0), re(N/2), re(1), im(1), re(2), im(2), ...].
   */
  forward(x: Float32Array): void {
    const { size, cos, sin } = this;
    const half = size / 2;

    // Even samples act as the real part and odd ones as the imaginary part of a half-size FFT.
    this.transform(x);

    // Untangle the two interleaved real transforms.
    const dc = x[0];
    x[0] = dc + x[1];
    x[1] = dc - x[1];
    for (let k = 1; k <= half / 2; k++) {
      const p = 2 * k, q = size - p;
      const ar = x[p], ai = x[p + 1], br = x[q], bi = x[q + 1];
      const er = (ar + br) / 2, ei = (ai - bi) / 2;
      const or = (ai + bi) / 2, oi = (br - ar) / 2;
      const wr = cos[k], wi = -sin[k];
      const tr = or * wr - oi * wi, ti = or * wi + oi * wr;
      x[p] = er + tr;
      x[p + 1] = ei + ti;
      x[q] = er - tr;
      x[q + 1] = ti - ei;
    }
  }

  /** Undoes `forward`, in place. */
  inverse(x: Float32Array): void {
    const { size, cos, sin } = this;
    const half = size / 2;
    // The steps of `forward` backwards: tangle, then run the half-size transform the other way by swapping the parts.
    const a = x[0], b = x[1];
    x[1] = (a + b) / 2;
    x[0] = (a - b) / 2;
    for (let k = 1; k <= half / 2; k++) {
      const p = 2 * k, q = size - p;
      const er = (x[p] + x[q]) / 2, ei = (x[p + 1] - x[q + 1]) / 2;
      const tr = (x[p] - x[q]) / 2, ti = (x[p + 1] + x[q + 1]) / 2;
      const or = tr * cos[k] - ti * sin[k], oi = ti * cos[k] + tr * sin[k];
      x[p] = ei + or;
      x[p + 1] = er - oi;
      x[q] = or - ei;
      x[q + 1] = er + oi;
    }
    this.transform(x);
    for (let i = 0; i < size; i += 2) {
      const re = x[i + 1] / half;
      x[i + 1] = x[i] / half;
      x[i] = re;
    }
  }

  /** The half-size complex transform inside of both. */
  private transform(x: Float32Array): void {
    const { size, rev, cos, sin } = this;
    const half = size / 2;
    for (let i = 0; i < half; i++) {
      const j = rev[i];
      if (j > i) {
        const a = x[2 * i], b = x[2 * i + 1];
        x[2 * i] = x[2 * j];
        x[2 * i + 1] = x[2 * j + 1];
        x[2 * j] = a;
        x[2 * j + 1] = b;
      }
    }
    for (let i = 0; i < size; i += 4) {
      const ar = x[i], ai = x[i + 1], br = x[i + 2], bi = x[i + 3];
      x[i] = ar + br;
      x[i + 1] = ai + bi;
      x[i + 2] = ar - br;
      x[i + 3] = ai - bi;
    }
    for (let len = 4; len <= half; len *= 2) {
      const step = size / len;
      const span = len; // half a block, in floats
      for (let start = 0; start < size; start += 2 * len) {
        for (let k = 0, t = 0; k < span; k += 2, t += step) {
          const wr = cos[t], wi = -sin[t];
          const p = start + k, q = p + span;
          const xr = x[q], xi = x[q + 1];
          const tr = xr * wr - xi * wi, ti = xr * wi + xi * wr;
          x[q] = x[p] - tr;
          x[q + 1] = x[p + 1] - ti;
          x[p] += tr;
          x[p + 1] += ti;
        }
      }
    }
  }

  /** Transforms `x` in place and writes |X|^2 for every bin to `out`. */
  power(x: Float32Array, out: Float32Array): void {
    this.forward(x);
    const half = this.size / 2;
    out[0] = x[0] * x[0];
    out[half] = x[1] * x[1];
    for (let k = 1; k < half; k++) {
      const re = x[2 * k], im = x[2 * k + 1];
      out[k] = re * re + im * im;
    }
  }
}

export function hann(size: number): Float32Array {
  const w = new Float32Array(size);
  for (let i = 0; i < size; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / size);
  return w;
}
