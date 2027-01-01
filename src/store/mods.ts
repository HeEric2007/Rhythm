import { PLAIN, sanitizeMode } from '../game/mode.ts';
import type { PlayMode } from '../types.ts';
import { readJson, writeJson } from './storage.ts';

const KEY = 'rhythm.mods';

/** The mods and the song speed that were chosen last, for every song. */
export function savedMods(): PlayMode {
  const { mods, rate } = sanitizeMode(readJson(KEY));
  return { ...PLAIN, mods, rate };
}

export function saveMods({ mods, rate }: PlayMode): void {
  writeJson(KEY, { mods, rate });
}
