/** Frames per decision, and frames ignored after a start or a change. */
const WINDOW = 90;
const SETTLE = 45;
const SLOW_MS = 21;

/**
 * Notes on time matter more than scenery: when frames come late, give up pixels, then the crowd.
 * A browser that limits itself to 30 frames a second (low battery) looks much like a slow graphics
 * chip, but its frames are perfectly even and fewer pixels do not help. Then everything stays.
 */
export class PaceGuard {
  /** 2 = everything, 1 = fewer pixels, 0 = no crowd either. */
  quality = 2;
  private frames = -SETTLE;
  private sum = 0;
  private squares = 0;
  private before = 0;
  private capped = false;

  /** Call at the start of a song: loading always costs a few frames. */
  settle(): void {
    this.frames = -SETTLE;
    this.sum = 0;
    this.squares = 0;
  }

  /** Feed the time since the last frame; true when `quality` has changed. */
  frame(gap: number): boolean {
    if (this.capped || gap <= 0 || gap > 250) return false;
    if (++this.frames <= 0) return false;
    this.sum += gap;
    this.squares += gap * gap;
    if (this.frames < WINDOW) return false;
    const mean = this.sum / this.frames;
    const spread = Math.sqrt(Math.max(0, this.squares / this.frames - mean * mean));
    this.settle();
    if (mean < SLOW_MS) return false;
    if (this.quality === 2) {
      this.before = mean;
      this.quality = 1;
      return true;
    }
    if (this.quality === 0) return false;
    this.capped = spread < 2 && mean > this.before * 0.95;
    this.quality = this.capped ? 2 : 0;
    return true;
  }
}
