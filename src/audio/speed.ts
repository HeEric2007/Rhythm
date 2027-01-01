import type { StretchReply, StretchRequest } from './stretch.worker.ts';

/** The sound of a run: the song itself, or a copy of it that was made for another speed. */
export interface Take {
  buffer: AudioBuffer;
  /** Speed the copy has when it is simply played. */
  rate: number;
  /** Song time of its first sample. */
  fromMs: number;
}

export interface Making {
  /** Never rejects: without a copy the song itself is played faster or slower, and the pitch moves with it. */
  take: Promise<Take>;
  /** 0 to 1. */
  done(): number;
}

export const asRecorded = (buffer: AudioBuffer): Take => ({ buffer, rate: 1, fromMs: 0 });

/** A longer copy would take too much memory. */
const MAX_SECONDS = 1200;
/** Shorter pieces are not worth a worker of their own. */
const PART_SECONDS = 25;
/** Samples by which neighbouring pieces overlap, and what each needs around it to be right at its ends. */
const SEAM = 1024;
const MARGIN = 16384;

interface Job extends Making {
  key: string;
  stop: AbortController;
}

/** Only the latest per song. The copies are large, and go when the song goes. */
const jobs = new WeakMap<AudioBuffer, Job>();

/** Starts making a copy for `rate`, or finds the one that is there. The part needed can be limited. */
export function makeTake(buffer: AudioBuffer, rate: number, fromMs = 0, toMs = Infinity): Making {
  const key = `${rate}|${fromMs}|${toMs}`;
  const old = jobs.get(buffer);
  if (old?.key === key) return old;
  old?.stop.abort();
  const stop = new AbortController();
  const from = Math.max(0, Math.floor((fromMs / 1000) * buffer.sampleRate));
  const to = Math.min(buffer.length, Math.ceil((toMs / 1000) * buffer.sampleRate));
  let done = 0;
  const job: Job = {
    key,
    stop,
    done: () => done,
    take:
      rate === 1 || to <= from || (to - from) / rate / buffer.sampleRate > MAX_SECONDS
        ? Promise.resolve(asRecorded(buffer))
        : make(buffer, rate, from, to, stop.signal, (d) => (done = d)).catch(() => asRecorded(buffer)),
  };
  jobs.set(buffer, job);
  return job;
}

/** Splits the work between workers and joins the pieces. */
async function make(
  buffer: AudioBuffer, rate: number, from: number, to: number, signal: AbortSignal, report: (done: number) => void,
): Promise<Take> {
  const { sampleRate, numberOfChannels } = buffer;
  const channels = Math.min(2, numberOfChannels);
  const length = Math.round((to - from) / rate);
  const spare = Math.max(1, (navigator.hardwareConcurrency || 2) - 1);
  const parts = Math.max(1, Math.min(4, spare, Math.round(length / sampleRate / PART_SECONDS)));
  const size = Math.ceil(length / parts);
  const out = new AudioBuffer({ length, numberOfChannels: channels, sampleRate });
  const shares = new Array<number>(parts).fill(0);

  await Promise.all(
    shares.map(async (_, p) => {
      const start = p * size - (p > 0 ? SEAM / 2 : 0);
      const end = Math.min(length, (p + 1) * size + SEAM / 2);
      const lead = Math.max(0, from + Math.floor(start * rate) - MARGIN);
      const slices = Array.from({ length: channels }, (_c, c) => buffer.getChannelData(c).slice(lead, from + Math.ceil(end * rate) + MARGIN));
      const made = await work({ channels: slices, sampleRate, rate }, signal, (d) => {
        shares[p] = d;
        report(shares.reduce((a, b) => a + b, 0) / parts);
      });
      // From a place in the whole copy to the same place in this piece.
      const skip = Math.round((from - lead) / rate);
      made.forEach((samples, c) => {
        const target = out.getChannelData(c);
        for (let i = start; i < end; i++) {
          const into = p > 0 ? Math.min(1, (i - start) / SEAM) : 1;
          const left = p + 1 < parts ? Math.min(1, (end - i) / SEAM) : 1;
          const gain = Math.sin((Math.min(into, left) * Math.PI) / 2);
          target[i] += (samples[i + skip] ?? 0) * gain;
        }
      });
    }),
  );
  return { buffer: out, rate, fromMs: (from / sampleRate) * 1000 };
}

function work(request: StretchRequest, signal: AbortSignal, report: (done: number) => void): Promise<Float32Array<ArrayBuffer>[]> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const worker = new Worker(new URL('./stretch.worker.ts', import.meta.url), { type: 'module' });
    const finish = (): void => {
      worker.terminate();
      signal.removeEventListener('abort', onAbort);
    };
    const onAbort = (): void => {
      finish();
      reject(signal.reason);
    };
    signal.addEventListener('abort', onAbort);
    worker.onmessage = ({ data }: MessageEvent<StretchReply>) => {
      if (data.type === 'progress') return report(data.done);
      finish();
      resolve(data.channels);
    };
    worker.onerror = (e) => {
      finish();
      reject(new Error(e.message || 'stretch_failed'));
    };
    worker.postMessage(request, request.channels.map((c) => c.buffer));
  });
}
