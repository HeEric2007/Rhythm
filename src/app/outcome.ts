import { ChartData } from '../game/chart-data.ts';
import { chartFor } from '../game/mode.ts';
import { saveGhost } from '../store/ghosts.ts';
import { recordDaily, type DailyOutcome } from '../store/daily.ts';
import { recordRun, type Played, type Progress } from '../store/progress.ts';
import { saveReplay } from '../store/replays.ts';
import { bestFor, recordResult } from '../store/scores.ts';
import { rememberSong } from '../store/song-facts.ts';
import type { PlayResult } from '../types.ts';
import type { Run } from './run.ts';
import type { Song } from './song.ts';

export interface Outcome {
  isBest: boolean;
  previous: PlayResult | null;
  /** null when this kind of run earns nothing. */
  progress: { before: Progress; after: Progress } | null;
  /** Only for a run of the daily challenge. */
  daily: DailyOutcome | null;
}

/** What is known about a run once it is over, or null when it was not played by hand to the end. */
function playedBy({ beatmap }: Song, result: PlayResult, run: Run): Played | null {
  if (run.autoplay) return null;
  const chart = chartFor(beatmap, result.difficulty, result.mode);
  const judged = result.counts.reduce((a, b) => a + b, 0);
  // Sudden death ends a run early.
  if (judged < new ChartData(chart).units) return null;
  const rate = result.mode?.rate ?? 1;
  return { result, notes: chart.notes.length, stars: chart.stars * rate, ms: beatmap.durationMs / rate };
}

const settled = new WeakMap<PlayResult, Outcome>();

/** Writes a result into the books. Coming back to the same result does not count it again. */
export function settle(song: Song, result: PlayResult, run: Run): Outcome {
  const known = settled.get(result);
  if (known) return known;
  const outcome = run.failed || run.practice || run.autoplay || run.watch ? nothing(result) : record(song, result, run);
  // A failed run is still the last one, and can be watched.
  if (run.record?.replay && !run.watch) void saveReplay(result.trackId, run.record.replay, outcome.isBest);
  settled.set(result, outcome);
  return outcome;
}

const nothing = (result: PlayResult): Outcome => ({ isBest: false, previous: bestFor(result.trackId, result.difficulty), progress: null, daily: null });

function record(song: Song, result: PlayResult, run: Run): Outcome {
  const played = playedBy(song, result, run);
  const daily = played && run.daily ? recordDaily(run.daily, result) : null;
  const progress = played && recordRun({ ...played, daily: daily?.completed });
  const score = recordResult(result);
  const { trackId, difficulty } = result;
  if (score.isBest) rememberSong(song.meta, song.beatmap);
  if (run.record && score.isBest) void saveGhost(trackId, difficulty, song.beatmap, run.record.scores);
  return { ...score, progress, daily };
}
