import type { PlayMode } from '../types.ts';

/** How a song is started, handed from screen to screen. */
export interface Run {
  autoplay?: boolean;
  /** Missing = the chart as made. */
  mode?: PlayMode;
  /** Day of the daily challenge this run belongs to, YYYY-MM-DD. */
  daily?: string;
  /** Ids of the tracks that follow this one. */
  queue?: string[];
}
