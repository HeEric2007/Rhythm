import type { RunRecord } from '../game/session.ts';
import type { Section } from '../game/practice.ts';
import type { PlayMode } from '../types.ts';

/** How a song is started, handed from screen to screen. */
export interface Run {
  autoplay?: boolean;
  /** Missing = the chart as made. */
  mode?: PlayMode;
  /** Only this part of the song, over and over, without a result. */
  practice?: Section;
  /** Day of the daily challenge this run belongs to, YYYY-MM-DD. */
  daily?: string;
  /** Ids of the tracks that follow this one. */
  queue?: string[];
  /** What there is to keep of the run that has just ended. */
  record?: RunRecord;
  /** The player failed and kept playing: the run counts for nothing. */
  failed?: boolean;
}

export const newSeed = (): number => Math.floor(Math.random() * 0x100000000);

/** The same once more. Random lanes are drawn again, except in the daily challenge. */
export function anew({ record: _record, failed: _failed, ...run }: Run): Run {
  if (run.daily || !run.mode?.mods.includes('random')) return run;
  return { ...run, mode: { ...run.mode, seed: newSeed() } };
}
