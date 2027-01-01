import { COMBO_PLACES, SCORE_PLACES, type StageShape } from '../types.ts';

export const DEFAULT_SHAPE: Readonly<StageShape> = Object.freeze({ noteSize: 1, laneWidth: 1, camera: 0.42, combo: 'center', score: 'topRight' });

/** Smallest and largest value, and the step between two that can be chosen. */
export const SHAPE_RANGE = {
  noteSize: [0.6, 1.1, 0.05],
  laneWidth: [0.7, 1.4, 0.05],
  camera: [0.26, 0.8, 0.02],
} as const;

/** Parts of `raw` that are usable, clamped; everything else comes from `base`. */
export function sanitizeShape(raw: unknown, base: StageShape = DEFAULT_SHAPE): StageShape {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const num = (key: keyof typeof SHAPE_RANGE): number => {
    const v = r[key];
    return typeof v === 'number' && Number.isFinite(v) ? Math.min(SHAPE_RANGE[key][1], Math.max(SHAPE_RANGE[key][0], v)) : base[key];
  };
  return {
    noteSize: num('noteSize'),
    laneWidth: num('laneWidth'),
    camera: num('camera'),
    combo: COMBO_PLACES.find((p) => p === r.combo) ?? base.combo,
    score: SCORE_PLACES.find((p) => p === r.score) ?? base.score,
  };
}

export const sameShape = (a: StageShape, b: StageShape): boolean =>
  a.noteSize === b.noteSize && a.laneWidth === b.laneWidth && a.camera === b.camera && a.combo === b.combo && a.score === b.score;
