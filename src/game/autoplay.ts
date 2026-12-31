import type { ChartData } from './chart-data.ts';
import type { Judge } from './judge.ts';

const TAP_MS = 70;

/** Plays every note exactly on time, however long the frames are. */
export class Autoplay {
  /** What the keys look like, for the receptors. */
  readonly down = new Uint8Array(4);
  private readonly until = new Float64Array(4);
  private readonly data: ChartData;
  private readonly judge: Judge;
  private next = 0;

  constructor(data: ChartData, judge: Judge) {
    this.data = data;
    this.judge = judge;
  }

  reset(): void {
    this.next = 0;
    this.down.fill(0);
  }

  step(t: number): void {
    const { times, ends, lanes, holds, count } = this.data;
    while (this.next < count && times[this.next] <= t) {
      const i = this.next++;
      const lane = lanes[i];
      this.judge.press(lane, times[i]);
      this.down[lane] = 1;
      this.until[lane] = holds[i] ? ends[i] : times[i] + TAP_MS;
    }
    for (let l = 0; l < 4; l++) if (this.down[l] && t >= this.until[l]) this.down[l] = 0;
  }
}
