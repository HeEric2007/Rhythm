import type { AnalysisStage, Beatmap, Follow, FollowedCharts } from '../types.ts';
import { followCharts } from './follow.ts';
import { analyse } from './index.ts';

export interface AnalyseRequest {
  mono: Float32Array;
  sampleRate: number;
}

/** Extra charts of a song that has a beatmap already. Both channels are at ANALYSIS_RATE. */
export interface FollowRequest {
  follow: Follow;
  left: Float32Array;
  right: Float32Array;
  map: Pick<Beatmap, 'beats' | 'downbeat' | 'steady' | 'bpm'>;
}

export type AnalyseReply =
  | { type: 'progress'; stage: AnalysisStage; ratio: number }
  | { type: 'done'; beatmap: Beatmap }
  | { type: 'followed'; charts: FollowedCharts }
  | { type: 'error'; message: string };

// The project compiles against the DOM lib, where `self` is a Window.
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<AnalyseRequest | FollowRequest>) => void) | null;
  postMessage(message: AnalyseReply): void;
};

scope.onmessage = ({ data }) => {
  const report = (stage: AnalysisStage, ratio: number): void => scope.postMessage({ type: 'progress', stage, ratio });
  try {
    if ('follow' in data) {
      const charts = followCharts(data.left, data.right, data.map, data.follow, (ratio) => report('charting', ratio));
      scope.postMessage({ type: 'followed', charts });
    } else scope.postMessage({ type: 'done', beatmap: analyse(data.mono, data.sampleRate, report) });
  } catch (error) {
    scope.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
