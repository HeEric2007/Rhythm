import { chartHash } from '../game/identity.ts';
import type { Beatmap, DifficultyId, PlayMode } from '../types.ts';
import { Shelf } from './shelf.ts';

/** About 10 KB each. */
const shelf = new Shelf('ghosts', 400);

/** The score after each judgement of a run; the first entry is 0. */
export type ScoreLine = Uint32Array<ArrayBuffer>;

const keyOf = (trackId: string, difficulty: DifficultyId, beatmap: Beatmap): string => `${trackId}|${difficulty}|v${beatmap.version}`;

/** Mirrored or shuffled, a chart asks for the same hits at the same times. With other notes there is nothing to compare. */
const comparable = (mode?: PlayMode): boolean => !mode || (!mode.tune && !mode.mods.includes('nolongs'));

export async function saveGhost(trackId: string, difficulty: DifficultyId, beatmap: Beatmap, scores: ScoreLine): Promise<void> {
  await shelf.put(keyOf(trackId, difficulty, beatmap), { hash: chartHash(beatmap.charts[difficulty].notes), scores });
}

/** How the score of the best run grew, or null when there is none for these notes. */
export async function loadGhost(trackId: string, difficulty: DifficultyId, beatmap: Beatmap, mode?: PlayMode): Promise<ScoreLine | null> {
  if (!comparable(mode)) return null;
  const raw = (await shelf.get(keyOf(trackId, difficulty, beatmap))) as { hash?: unknown; scores?: unknown } | null;
  const { notes } = beatmap.charts[difficulty];
  if (!raw || raw.hash !== chartHash(notes) || !(raw.scores instanceof Uint32Array)) return null;
  const units = notes.reduce((n, { d }) => n + (d > 0 ? 2 : 1), 0);
  return raw.scores.length === units + 1 ? (raw.scores as ScoreLine) : null;
}
