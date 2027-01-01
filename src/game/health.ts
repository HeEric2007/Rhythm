import type { Judgement } from '../types.ts';

/**
 * Per judgement, as a share of a full bar. About one miss in six hits can be made up for, which lets
 * players with 80% accuracy through and ends runs below about 70%.
 */
const CHANGE = [0.014, 0.012, 0.006, 0, -0.045] as const;

/** Misses drain it, good hits fill it up again. */
export class Health {
  /** 1 = full, 0 = the run is over. */
  value = 1;

  judged(judgement: Judgement): void {
    if (this.value > 0) this.value = Math.min(1, Math.max(0, this.value + CHANGE[judgement]));
  }
}
