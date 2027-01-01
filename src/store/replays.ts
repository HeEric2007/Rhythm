import { chartFor } from '../game/mode.ts';
import { checkReplay } from '../game/replay.ts';
import type { Replay } from '../game/replay.ts';
import type { Beatmap, DifficultyId } from '../types.ts';
import { Shelf } from './shelf.ts';

/** At most about 50 KB each: the last and the best run of some fifty charts. */
const shelf = new Shelf('replays', 100);

export type Which = 'best' | 'last';

export async function saveReplay(trackId: string, replay: Replay, isBest: boolean): Promise<void> {
  const slot = `${trackId}|${replay.difficulty}`;
  // Both at once, so that whoever asks right afterwards waits for both.
  await Promise.all([shelf.put(`${slot}|last`, replay), isBest && shelf.put(`${slot}|best`, replay)]);
}

/** Null when there is none, or when it was made with other notes than today's. That one is thrown away. */
export async function loadReplay(trackId: string, difficulty: DifficultyId, which: Which, beatmap: Beatmap): Promise<Replay | null> {
  const key = `${trackId}|${difficulty}|${which}`;
  const raw = await shelf.get(key);
  if (!raw) return null;
  const replay = checkReplay(raw, beatmap.version, (mode) => chartFor(beatmap, difficulty, mode));
  if (!replay) void shelf.remove(key);
  return replay;
}
