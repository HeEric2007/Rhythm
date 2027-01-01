import { go } from '../app/nav.ts';
import type { Run } from '../app/run.ts';
import type { Song } from '../app/song.ts';
import { loadReplay } from '../store/replays.ts';
import { bestFor } from '../store/scores.ts';
import type { DifficultyId, PlayResult } from '../types.ts';
import { button } from '../ui/controls.ts';
import { playScreen } from './play.ts';
import { resultsScreen } from './results.ts';
import { songScreen } from './song.ts';

/** For the results: watch the run they are about, and come back. Null when it was not written down. */
export function replayButton(song: Song, result: PlayResult, run: Run): HTMLButtonElement | null {
  const replay = run.record?.replay;
  if (!replay) return null;
  // The same result object, which is never counted twice.
  const back = (): void => go(resultsScreen(song, result, run));
  return button('Watch replay', () => go(playScreen(song, result.difficulty, { watch: { replay, back } })));
}

/** For the song screen: watch the best run or, when that was not kept, the last one. */
export function watchControl(song: Song): { button: HTMLButtonElement; show(difficulty: DifficultyId): void } {
  const { meta, beatmap } = song;
  let open = (): void => {};
  let shown: DifficultyId | null = null;
  const el = button('Watch best run', () => open());
  el.hidden = true;

  const show = async (difficulty: DifficultyId): Promise<void> => {
    if (difficulty === shown) return;
    shown = difficulty;
    el.hidden = true;
    const best = await loadReplay(meta.id, difficulty, 'best', beatmap);
    // The best score may be from a run of which there is no replay.
    const isBest = best !== null && best.score === bestFor(meta.id, difficulty)?.score;
    const replay = isBest ? best : await loadReplay(meta.id, difficulty, 'last', beatmap);
    if (difficulty !== shown || !replay) return;
    el.firstChild!.textContent = isBest ? 'Watch best run' : 'Watch last run';
    open = () => go(playScreen(song, difficulty, { watch: { replay, back: () => go(songScreen(song, difficulty)) } }));
    el.hidden = false;
  };
  return { button: el, show: (difficulty) => void show(difficulty) };
}
