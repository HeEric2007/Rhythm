/** A long combo lights up the stage: [combo, how much]. */
const STEPS = [[200, 1], [100, 0.7], [50, 0.4]] as const;
const RISE_MS = 900;
const FALL_MS = 450;

/** Moves slowly towards what the combo is worth, so that the light swells and fades but never flashes. */
export class Fever {
  /** 0 to 1. */
  level = 0;

  step(combo: number, ms: number): void {
    let goal = 0;
    for (const [from, much] of STEPS) {
      if (combo >= from) {
        goal = much;
        break;
      }
    }
    const gap = goal - this.level;
    if (gap === 0) return;
    this.level = Math.abs(gap) < 0.002 ? goal : this.level + gap * (1 - Math.exp(-ms / (gap > 0 ? RISE_MS : FALL_MS)));
  }
}
