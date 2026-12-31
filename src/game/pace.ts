/** Frames per decision, and frames ignored after a start or a change. */
const WINDOW = 90;
const SETTLE = 45;
const SLOW_MS = 21;

/**
 * Notes on time matter more than scenery: when frames come late, give up pixels, then the crowd.
 * A browser that is itself limited to 30 frames a second (low battery) looks the same as a slow
 * graphics chip, so if giving things up does not help, everything comes back and stays.
 */
export class PaceGuard {
  /** 2 = everything, 1 = fewer pixels, 0 = no crowd either. */
  quality = 2;
  private frames = -SETTLE;
  private sum = 0;
  private before = 0;
  private capped = false;

  /** Call at the start of a song: loading always costs a few frames. */
  settle(): void {
    this.frames = -SETTLE;
    this.sum = 0;
  }

  /** Feed the time since the last frame; true when `quality` has changed. */
  frame(gap: number): boolean {
    if (this.capped || gap <= 0 || gap > 250) return false;
    if (++this.frames <= 0) return false;
    this.sum += gap;
    if (this.frames < WINDOW) return false;
    const mean = this.sum / this.frames;
    this.settle();
    if (mean < SLOW_MS) return false;
    if (this.quality === 2) this.before = mean;
    if (this.quality > 0) {
      this.quality--;
      return true;
    }
    this.capped = true;
    if (mean < this.before * 0.85) return false;
    this.quality = 2;
    return true;
  }
}
