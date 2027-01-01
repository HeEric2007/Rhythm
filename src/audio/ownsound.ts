import { getFile, putFile } from '../store/files.ts';

/** One short sound of the player's, ready to be played on a hit. */
export interface Samples {
  rate: number;
  /** One or two, equally long. */
  channels: Float32Array<ArrayBuffer>[];
}

const KEY = 'sound:own';
export const MAX_SECONDS = 1;
const MAX_FILE = 5e6;
/** Where the sound begins: the first sample this loud, compared with the loudest. */
const ONSET = 0.08;
const FADE_IN_S = 0.0005;
const FADE_OUT_S = 0.03;
const PEAK = 0.7;

/** From the attack on, at most a second, at an even level. Null when there is nothing to hear. */
export function trimSound(channels: readonly Float32Array[], rate: number): Samples | null {
  const length = Math.min(...channels.map((c) => c.length));
  const loudness = (i: number): number => Math.max(...channels.map((c) => Math.abs(c[i])));
  let peak = 0;
  for (let i = 0; i < length; i++) peak = Math.max(peak, loudness(i));
  if (!(peak > 0.002) || !Number.isFinite(peak)) return null;
  let from = 0;
  while (loudness(from) < peak * ONSET) from++;
  const fadeIn = Math.max(1, Math.round(rate * FADE_IN_S));
  from = Math.max(0, from - fadeIn);
  let to = length;
  while (loudness(to - 1) < peak * 0.004) to--;
  to = Math.min(to, from + Math.round(rate * MAX_SECONDS));
  const n = to - from;
  const fadeOut = Math.min(n, Math.round(rate * FADE_OUT_S));
  return {
    rate,
    channels: channels.slice(0, 2).map((c) => {
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = (c[from + i] * PEAK * Math.min(1, i / fadeIn, (n - 1 - i) / fadeOut)) / peak;
      return out;
    }),
  };
}

/** 16 bits are plenty and take half the room. */
export function packSound({ rate, channels }: Samples): { rate: number; channels: ArrayBuffer[] } {
  return { rate, channels: channels.map((c) => Int16Array.from(c, (v) => Math.round(Math.max(-1, Math.min(1, v)) * 32767)).buffer) };
}

export function unpackSound(raw: unknown): Samples | null {
  const { rate, channels } = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if (typeof rate !== 'number' || !(rate >= 8000 && rate <= 96000)) return null;
  if (!Array.isArray(channels) || channels.length < 1 || channels.length > 2) return null;
  const size = (channels[0] as ArrayBuffer | null)?.byteLength;
  if (!size || size % 2 || size / 2 > rate * MAX_SECONDS + 1) return null;
  if (!channels.every((c) => c instanceof ArrayBuffer && c.byteLength === size)) return null;
  return { rate, channels: channels.map((c) => Float32Array.from(new Int16Array(c as ArrayBuffer), (v) => v / 32767)) };
}

let cached: Promise<Samples | null> | null = null;

/** The stored sound, or null. Read once. */
export const ownSound = (): Promise<Samples | null> => (cached ??= getFile(KEY).then(unpackSound));

/** Rejects with a message for the player. */
export async function importSound(file: File, decode: (data: Blob) => Promise<AudioBuffer>): Promise<void> {
  if (file.size > MAX_FILE) throw new Error('That file is too big. Choose a short sound under 5 MB.');
  let buffer: AudioBuffer;
  try {
    buffer = await decode(file);
  } catch {
    throw new Error("This browser can't read that sound. Try a WAV or an MP3.");
  }
  const sound = trimSound(Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) => buffer.getChannelData(i)), buffer.sampleRate);
  if (!sound) throw new Error('That sound is silent. Choose another one.');
  cached = Promise.resolve(sound);
  await putFile(KEY, packSound(sound));
}
