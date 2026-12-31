import type { AnalysisStage, Beatmap } from '../types.ts';
import { analyse } from './index.ts';

export interface AnalyseRequest {
  mono: Float32Array;
  sampleRate: number;
}

export type AnalyseReply =
  | { type: 'progress'; stage: AnalysisStage; ratio: number }
  | { type: 'done'; beatmap: Beatmap }
  | { type: 'error'; message: string };

// The project compiles against the DOM lib, where `self` is a Window.
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<AnalyseRequest>) => void) | null;
  postMessage(message: AnalyseReply): void;
};

scope.onmessage = ({ data }) => {
  try {
    const beatmap = analyse(data.mono, data.sampleRate, (stage, ratio) => {
      scope.postMessage({ type: 'progress', stage, ratio });
    });
    scope.postMessage({ type: 'done', beatmap });
  } catch (error) {
    scope.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
