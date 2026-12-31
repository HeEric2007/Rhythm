import type { Chart } from '../types.ts';

export const NoteState = {
  Pending: 0,
  /** Hold whose head was hit and that is still running. */
  Holding: 1,
  /** Finished: no longer drawn. */
  Done: 2,
  /** Hold released too early. */
  Dropped: 3,
  Missed: 4,
} as const;

/** A chart as flat arrays, shared by the judge, autoplay and the renderer. */
export class ChartData {
  readonly count: number;
  readonly times: Float64Array;
  /** Equal to `times` for taps. */
  readonly ends: Float64Array;
  readonly lanes: Uint8Array;
  readonly holds: Uint8Array;
  readonly state: Uint8Array;
  /** Note indices grouped by lane; lane k is [laneStart[k], laneStart[k + 1]). */
  readonly laneNotes: Int32Array;
  readonly laneStart = new Int32Array(5);
  /** Judgements in the chart: one per tap, two per hold. */
  readonly units: number;
  /** End of the last note, 0 when empty. */
  readonly lastEnd: number;

  constructor(chart: Pick<Chart, 'notes'>) {
    const { notes } = chart;
    const n = notes.length;
    this.count = n;
    this.times = new Float64Array(n);
    this.ends = new Float64Array(n);
    this.lanes = new Uint8Array(n);
    this.holds = new Uint8Array(n);
    this.state = new Uint8Array(n);
    this.laneNotes = new Int32Array(n);
    let units = 0;
    let last = 0;
    for (let i = 0; i < n; i++) {
      const { t, d, lane } = notes[i];
      this.times[i] = t;
      this.ends[i] = t + d;
      this.lanes[i] = lane;
      this.holds[i] = d > 0 ? 1 : 0;
      units += d > 0 ? 2 : 1;
      if (t + d > last) last = t + d;
      this.laneStart[lane + 1]++;
    }
    for (let l = 0; l < 4; l++) this.laneStart[l + 1] += this.laneStart[l];
    const fill = this.laneStart.slice(0, 4);
    for (let i = 0; i < n; i++) this.laneNotes[fill[this.lanes[i]]++] = i;
    this.units = units;
    this.lastEnd = last;
  }
}
