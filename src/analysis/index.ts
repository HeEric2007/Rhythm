import type { AnalysisStage, Beatmap } from '../types.ts';
import { buildCharts } from './chart.ts';
import { ANALYSIS_RATE, FPS, detectOnsets, extractFeatures, frameTime, type Features } from './onsets.ts';
import { trackBeats, type BeatGrid } from './tempo.ts';
import { clamp, hashAudio, percentile, resample } from './util.ts';

export const BEATMAP_VERSION = 3;

const ENERGY_POINTS = 200;
const PREVIEW_SECONDS = 15;

/** Turns mono audio into a playable beatmap. Throws `no_beat` when nothing in it can be charted. */
export function analyse(
  mono: Float32Array, sampleRate: number, onProgress?: (stage: AnalysisStage, ratio: number) => void,
): Beatmap {
  if (!(sampleRate > 0) || mono.length === 0) throw new Error('no_beat');
  const duration = mono.length / sampleRate;
  onProgress?.('listening', 0);
  const audio = resample(sanitise(mono), sampleRate, ANALYSIS_RATE);
  const features = extractFeatures(audio, (r) => onProgress?.('listening', r));
  const onsets = detectOnsets(audio, features);
  onProgress?.('listening', 1);
  if (onsets.length === 0) throw new Error('no_beat');

  onProgress?.('tempo', 0);
  const grid = trackBeats(features, onsets, duration);
  onProgress?.('tempo', 1);

  onProgress?.('charting', 0);
  const charts = buildCharts(features, onsets, grid, duration, hashAudio(audio));
  if (charts.expert.notes.length === 0) throw new Error('no_beat');
  const energy = energyContour(audio);
  const map: Beatmap = {
    version: BEATMAP_VERSION,
    bpm: Math.round(grid.bpm * 100) / 100,
    beats: Array.from(grid.beats, (t) => Math.round(t * 1e5) / 100),
    downbeat: grid.downbeat,
    steady: grid.steady,
    energy,
    previewAt: Math.round(findPreview(features, grid, duration) * 1000),
    durationMs: Math.round(duration * 1000),
    charts,
  };
  onProgress?.('charting', 1);
  return map;
}

function sanitise(x: Float32Array): Float32Array {
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = Number.isFinite(x[i]) ? clamp(x[i], -4, 4) : 0;
  return out;
}

function energyContour(x: Float32Array): number[] {
  const rms = new Float64Array(ENERGY_POINTS);
  for (let p = 0; p < ENERGY_POINTS; p++) {
    const a = Math.floor((p * x.length) / ENERGY_POINTS), b = Math.max(a + 1, Math.floor(((p + 1) * x.length) / ENERGY_POINTS));
    let sum = 0;
    for (let i = a; i < b && i < x.length; i++) sum += x[i] * x[i];
    rms[p] = Math.sqrt(sum / (b - a));
  }
  const top = percentile(rms, 0.98) || 1;
  return Array.from(rms, (_, i) => {
    const v = 0.25 * rms[Math.max(0, i - 1)] + 0.5 * rms[i] + 0.25 * rms[Math.min(ENERGY_POINTS - 1, i + 1)];
    return Math.round(clamp(v / top, 0, 1) * 1000) / 1000;
  });
}

/** Loudest and busiest passage, starting on a downbeat. */
function findPreview(f: Features, grid: BeatGrid, duration: number): number {
  if (duration <= PREVIEW_SECONDS + 1) return 0;
  const span = Math.round(PREVIEW_SECONDS * FPS);
  const level = new Float64Array(f.frames + 1);
  for (let i = 0; i < f.frames; i++) {
    level[i + 1] = level[i] + 10 ** (f.loudness[i] / 20) + 0.8 * f.total[i];
  }
  let best = 0, bestLevel = -1;
  for (let i = grid.downbeat; i < grid.beats.length; i += 4) {
    const t = grid.beats[i];
    if (t + PREVIEW_SECONDS > duration) break;
    let a = 0;
    while (a < f.frames && frameTime(a) < t) a = Math.max(a + 1, Math.floor(t * FPS));
    const v = level[Math.min(f.frames, a + span)] - level[Math.min(f.frames, a)];
    // Earlier passages win near-ties: the first chorus is the one people know.
    if (v > bestLevel * 1.02) { bestLevel = v; best = t; }
  }
  return best;
}
