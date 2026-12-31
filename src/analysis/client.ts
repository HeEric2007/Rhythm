import type { AnalysisStage, Beatmap } from '../types.ts';
import type { AnalyseReply, AnalyseRequest } from './worker.ts';

/**
 * Analyses audio off the main thread. The buffer behind `mono` is transferred, so the
 * caller must not use it afterwards. Rejects with `no_beat`, or an AbortError.
 */
export function analyseInWorker(
  mono: Float32Array,
  sampleRate: number,
  onProgress?: (stage: AnalysisStage, ratio: number) => void,
  signal?: AbortSignal,
): Promise<Beatmap> {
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
      if (data.type === 'done') resolve(data.beatmap);
      else reject(new Error(data.message));
    };
    worker.onerror = (event) => {
      finish();
      reject(new Error(event.message || 'analysis_failed'));
    };
    const request: AnalyseRequest = { mono, sampleRate };
    worker.postMessage(request, [mono.buffer]);
  });
}

function abortError(): DOMException {
  return new DOMException('Analysis was cancelled', 'AbortError');
}
