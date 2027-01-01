/** Counts on the beat, at a pace that is comfortable whatever the tempo. */
const PACE_MS = 500;

export interface Countdown {
  /** Song time of the "3"; the "2" and "1" follow `step` apart. */
  from: number;
  step: number;
}

/**
 * Where to continue from after a pause at `at`: three counts on the song's own
 * beats, the last one half to one and a half steps before `at`. At another song
 * speed the counts are as far apart in real time.
 */
export function planCountdown(at: number, beats: readonly number[], rate = 1): Countdown {
  const pace = PACE_MS * rate;
  let lo = 0;
  let hi = beats.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (beats[mid] <= at) lo = mid;
    else hi = mid - 1;
  }
  const i = Math.min(lo, beats.length - 2);
  let step = pace;
  let origin = at;
  if (i >= 0 && beats[i + 1] > beats[i]) {
    step = beats[i + 1] - beats[i];
    origin = beats[i];
    while (step >= pace * Math.SQRT2) step /= 2;
    while (step < pace / Math.SQRT2) step *= 2;
  }
  const last = origin + Math.floor((at - step / 2 - origin) / step) * step;
  return { from: last - 2 * step, step };
}
