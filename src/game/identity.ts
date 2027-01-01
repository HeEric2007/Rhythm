import type { Note } from '../types.ts';

/** A number that changes when any note changes, to tell charts apart. FNV-1a over tenths of a ms. */
export function chartHash(notes: readonly Note[]): number {
  let h = 0x811c9dc5 ^ notes.length;
  const add = (v: number): void => {
    for (let i = 0; i < 4; i++) {
      h ^= (v >>> (i * 8)) & 255;
      h = Math.imul(h, 0x01000193);
    }
  };
  for (const { t, d, lane } of notes) {
    add(Math.round(t * 10));
    add(Math.round(d * 10) * 4 + lane);
  }
  return h >>> 0;
}
