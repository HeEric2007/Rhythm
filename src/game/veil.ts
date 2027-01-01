import type { ModId } from '../types.ts';

/**
 * The part of the way on which notes can be seen, for Hidden and Sudden. Places are shares of the way
 * to the receptor: 1 is where notes appear, 0 is the receptor. With both mods, both ends give way so
 * that about a third of the way stays clear.
 */
export class Veil {
  /** Gone below the first, clear above the second. */
  readonly near: readonly [number, number];
  /** Clear below the first, not there yet above the second. */
  readonly far: readonly [number, number];

  constructor(hidden: boolean, sudden: boolean) {
    this.near = !hidden ? [-9, -8] : sudden ? [0.16, 0.28] : [0.3, 0.48];
    this.far = !sudden ? [8, 9] : hidden ? [0.62, 0.74] : [0.44, 0.58];
  }

  /** How much of a note is there, 0 to 1. */
  at(place: number): number {
    const { near, far } = this;
    const a = (place - near[0]) / (near[1] - near[0]);
    const b = (far[1] - place) / (far[1] - far[0]);
    const v = a < b ? a : b;
    return v <= 0 ? 0 : v >= 1 ? 1 : v;
  }
}

export const veilFor = (mods: readonly ModId[]): Veil | null =>
  mods.includes('hidden') || mods.includes('sudden') ? new Veil(mods.includes('hidden'), mods.includes('sudden')) : null;
