/** Experience for a finished run. `notes` and `stars` are those of the chart that was played. */
export function xpFor({ accuracy, notes, stars }: { accuracy: number; notes: number; stars: number }): number {
  // Squared, so that playing well beats playing long.
  return Math.round(accuracy ** 2 * (30 + notes * (0.4 + 0.12 * stars)));
}

/** From `level` to the next one. Each step is a little longer: two or three songs at first, a good evening at level 30. */
const xpToNext = (level: number): number => 150 + 50 * (level - 1);

/** What it takes to get from nothing to `level`. */
export const xpAt = (level: number): number => ((level - 1) * (xpToNext(1) + xpToNext(level - 1))) / 2;

export interface Level {
  /** From 1. */
  level: number;
  /** Earned since this level began, out of `need`. */
  into: number;
  need: number;
}

export function levelAt(xp: number): Level {
  // xpAt(n + 1) = 25n² + 125n, solved for n.
  let level = Math.max(1, Math.floor((Math.sqrt(125 ** 2 + 100 * xp) - 125) / 50) + 1);
  while (xpAt(level + 1) <= xp) level++;
  while (level > 1 && xpAt(level) > xp) level--;
  return { level, into: xp - xpAt(level), need: xpToNext(level) };
}
