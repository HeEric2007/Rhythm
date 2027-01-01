import type { Beatmap, Chart } from '../types.ts';

/** A part of the song that is played over and over. */
export interface Section {
  fromMs: number;
  /** null = to the end of the song. */
  toMs: number | null;
}

/** A note this little before a bar line belongs to it. */
const EARLY_MS = 30;
/** The part that is suggested is about this long. */
const SUGGESTED_MS = 15000;

/** Where a section can begin and end: every bar line, and the start and the end of the song. */
export function barLines({ beats, downbeat, durationMs }: Beatmap): number[] {
  const lines = [0];
  for (let i = downbeat; i < beats.length; i += 4) if (beats[i] > EARLY_MS && beats[i] < durationMs - EARLY_MS) lines.push(beats[i]);
  lines.push(durationMs);
  return lines;
}

/** The notes between two times, and how long notes are cut off at the end. */
export function sectionChart(chart: Chart, { fromMs, toMs }: Section): Chart {
  const end = toMs ?? Infinity;
  const notes = chart.notes
    .filter((n) => n.t >= fromMs - EARLY_MS && n.t < end - EARLY_MS)
    .map((n) => (n.t + n.d > end ? { ...n, d: Math.max(0, end - n.t) } : n));
  return { ...chart, notes };
}

/** Indices of the bar lines around the 8, 4 or 2 bars with the most notes. */
export function busiest(chart: Chart, lines: readonly number[]): [number, number] {
  const bars = lines.length - 1;
  // The bars at both ends can be odd ones.
  const length = bars > 2 ? (lines[bars - 1] - lines[1]) / (bars - 2) : lines[bars] - lines[0];
  const size = Math.min(bars, [8, 4].find((n) => n * length <= SUGGESTED_MS * 1.15) ?? 2);
  const counts = new Array<number>(bars).fill(0);
  let bar = 0;
  for (const n of chart.notes) {
    while (bar < bars - 1 && n.t >= lines[bar + 1] - EARLY_MS) bar++;
    counts[bar]++;
  }
  let best = 0;
  let most = -1;
  for (let i = 0; i + size <= bars; i++) {
    let sum = 0;
    for (let k = i; k < i + size; k++) sum += counts[k];
    if (sum > most) {
      most = sum;
      best = i;
    }
  }
  return [best, best + size];
}
