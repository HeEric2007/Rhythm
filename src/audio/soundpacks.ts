/**
 * Hit sounds made of numbers, like the tick. Each is loudest right at the start, because a sound
 * that swells is heard later than it was played.
 */
export type RenderSound = (sampleRate: number, pitch: number, level: number) => Float32Array<ArrayBuffer>;

/** Runs `sample(t, noise)` for `seconds` and lets the last few ms fade to nothing. */
function render(sampleRate: number, seconds: number, attack: number, level: number, sample: (t: number, white: number) => number): Float32Array<ArrayBuffer> {
  const n = Math.ceil(sampleRate * seconds);
  const out = new Float32Array(n);
  let seed = 0x1d872b41;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    out[i] = sample(t, seed / 2147483648) * Math.min(1, t / attack) * Math.min(1, (n - 1 - i) / (sampleRate * 0.006)) * level;
  }
  return out;
}

const TAU = 2 * Math.PI;

/** Noise through a band of a hand's size. The echoes of a real clap come after the hit here, and quieter. */
export const renderClap: RenderSound = (sampleRate, pitch, level) => {
  const f = 2 * Math.sin((Math.PI * 1250 * pitch) / sampleRate);
  let low = 0;
  let band = 0;
  return render(sampleRate, 0.15, 0.0005, level, (t, white) => {
    low += f * band;
    band += f * (white - low - 0.75 * band);
    const echo = (at: number, loud: number, fall: number): number => (t < at ? 0 : loud * Math.exp(-(t - at) / fall));
    return (band * 1.15 + white * 0.18) * (echo(0, 1, 0.006) + echo(0.011, 0.45, 0.005) + echo(0.021, 0.4, 0.028)) * 1.35;
  });
};

/** A tight kick: a falling tone, and a click that small speakers can play too. */
export const renderDrum: RenderSound = (sampleRate, pitch, level) => {
  let phase = 0;
  return render(sampleRate, 0.17, 0.0004, level, (t, white) => {
    phase += (TAU * pitch * (88 + 330 * Math.exp(-t / 0.011))) / sampleRate;
    const skin = Math.sin(phase) + 0.25 * Math.sin(2 * phase) * Math.exp(-t / 0.03);
    return skin * Math.exp(-t / 0.045) * 0.56 + white * Math.exp(-t / 0.0022) * 0.26;
  });
};

/** Partials of a small bell. Cosines start at their loudest. */
export const renderBell: RenderSound = (sampleRate, pitch, level) =>
  render(sampleRate, 0.4, 0.0005, level, (t, white) => {
    const partial = (ratio: number, loud: number, fall: number): number => loud * Math.cos(TAU * 1318.5 * pitch * ratio * t) * Math.exp(-t / fall);
    return partial(1, 0.26, 0.1) + partial(2.0, 0.13, 0.07) + partial(2.76, 0.1, 0.045) + partial(5.4, 0.08, 0.015) + white * Math.exp(-t / 0.0015) * 0.12;
  });

/** A fingertip on wood, for late evenings. */
export const renderSoft: RenderSound = (sampleRate, pitch, level) => {
  let low = 0;
  return render(sampleRate, 0.09, 0.0011, level, (t, white) => {
    low += (white - low) * 0.12;
    return Math.cos(TAU * 430 * pitch * t) * Math.exp(-t / 0.014) * 0.34 + Math.cos(TAU * 1010 * pitch * t) * Math.exp(-t / 0.006) * 0.1 + low * Math.exp(-t / 0.005) * 0.5;
  });
};
