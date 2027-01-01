import { PLAIN, sanitizeTune } from '../game/mode.ts';
import type { ChartTune, PlayMode } from '../types.ts';
import { readJson, writeJson } from './storage.ts';

const KEY = 'rhythm.tunes';
const MAX_SONGS = 200;

const load = (): [string, unknown][] => {
  const raw = readJson(KEY);
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? Object.entries(raw) : [];
};

/** How the player changed the charts of a song, or null for the charts as made. */
export const getTune = (trackId: string): ChartTune | null => sanitizeTune(load().find(([id]) => id === trackId)?.[1]);

export function setTune(trackId: string, tune: ChartTune | null): void {
  const rest = load().filter(([id]) => id !== trackId);
  const clean = sanitizeTune(tune);
  writeJson(KEY, Object.fromEntries((clean ? [...rest, [trackId, clean] as const] : rest).slice(-MAX_SONGS)));
}

/** `mode` with the chart the player chose for this song. */
export const tunedMode = (trackId: string, mode: PlayMode = PLAIN): PlayMode => ({ ...mode, tune: getTune(trackId) });
