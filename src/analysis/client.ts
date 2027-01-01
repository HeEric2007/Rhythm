import type { AnalysisStage, Beatmap, Follow, FollowedCharts } from '../types.ts';
import type { AnalyseReply, AnalyseRequest, FollowRequest } from './worker.ts';

type Stage = (stage: AnalysisStage, ratio: number) => void;

/**
 * Analyses audio off the main thread. The buffer behind `mono` is transferred, so the
 * caller must not use it afterwards. Rejects with `no_beat`, or an AbortError.
 */
export function analyseInWorker(mono: Float32Array, sampleRate: number, onProgress?: Stage, signal?: AbortSignal): Promise<Beatmap> {
  const request: AnalyseRequest = { mono, sampleRate };
  return run(request, [mono.buffer], onProgress, signal, (reply) => (reply.type === 'done' ? reply.beatmap : undefined));
}

/** Extra charts that follow one part of the music. Both channels are transferred too. */
export function followInWorker(
  [left, right]: [Float32Array, Float32Array], beatmap: Beatmap, follow: Follow, onProgress?: (ratio: number) => void, signal?: AbortSignal,
): Promise<FollowedCharts> {
  const { beats, downbeat, steady, bpm } = beatmap;
  const request: FollowRequest = { follow, left, right, map: { beats, downbeat, steady, bpm } };
  return run(request, [left.buffer, right.buffer], (_, ratio) => onProgress?.(ratio), signal, (reply) => (reply.type === 'followed' ? reply.charts : undefined));
}

function run<T>(
  request: AnalyseRequest | FollowRequest, transfer: Transferable[], onProgress: Stage | undefined, signal: AbortSignal | undefined, take: (reply: AnalyseReply) => T | undefined,
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    const finish = () => {
      worker.terminate();
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      finish();
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort);
    worker.onmessage = ({ data }: MessageEvent<AnalyseReply>) => {
      if (data.type === 'progress') {
        onProgress?.(data.stage, data.ratio);
        return;
      }
      finish();
      const result = take(data);
      if (result !== undefined) resolve(result);
      else reject(new Error(data.type === 'error' ? data.message : 'analysis_failed'));
    };
    worker.onerror = (event) => {
      finish();
      reject(new Error(event.message || 'analysis_failed'));
    };
    worker.postMessage(request, transfer);
  });
}

function abortError(): DOMException {
  return new DOMException('Analysis was cancelled', 'AbortError');
}
