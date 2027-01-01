/** What a run is worth, to compare runs on different songs and charts. Squared like XP, so that clean runs beat wild ones. */
export const pointsFor = ({ stars, rate = 1, accuracy }: { stars: number; rate?: number; accuracy: number }): number =>
  Math.round(100 * stars * rate * accuracy ** 2);
