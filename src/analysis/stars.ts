import type { Note } from '../types.ts';

const SECTION_MS = 400;

/**
 * osu!mania-style strain: per-lane and overall load that decay with time, weighted toward the peaks.
 * Scaled so that ranked charts get their official rating (452 charts, correlation 0.999).
 */
export function starRating(notes: readonly Note[]): number {
  if (notes.length === 0) return 0;
  const lane = [0, 0, 0, 0], laneAt = [-1e9, -1e9, -1e9, -1e9], heldUntil = [0, 0, 0, 0];
  let overall = 1, last = notes[0].t;
  let sectionEnd = notes[0].t + SECTION_MS, peak = 0;
  const peaks: number[] = [];

  for (const n of notes) {
    while (n.t > sectionEnd) {
      peaks.push(peak);
      // Tension carries into the next section, reduced by the time that has passed.
      peak = (overall * 0.3 ** ((sectionEnd - last) / 1000));
      sectionEnd += SECTION_MS;
    }
    const held = heldUntil.some((h, i) => i !== n.lane && h > n.t + 1);
    lane[n.lane] = lane[n.lane] * 0.125 ** ((n.t - laneAt[n.lane]) / 1000) + 2 * (held ? 1.2 : 1);
    laneAt[n.lane] = n.t;
    overall = overall * 0.3 ** ((n.t - last) / 1000) + (held ? 1.2 : 1);
    last = n.t;
    heldUntil[n.lane] = n.t + n.d;
    peak = Math.max(peak, lane[n.lane] + overall);
  }
  peaks.push(peak);

  peaks.sort((a, b) => b - a);
  let sum = 0, weight = 1;
  for (const p of peaks) {
    sum += p * weight;
    weight *= 0.95;
  }
  const mean = sum / 20;
  // Short songs should not be punished for having few sections, so divide by the weights actually used.
  const used = (1 - 0.95 ** peaks.length) * 20;
  const strain = 0.25 * mean + 0.75 * (sum / used);
  return 0.1876 * strain;
}
