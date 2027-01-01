import { go } from '../app/nav.ts';
import { anew, type Run } from '../app/run.ts';
import { loadSong, type Song } from '../app/song.ts';
import { listTracks } from '../store/library.ts';
import { favorites, playlists } from '../store/playlists.ts';
import { tunedMode } from '../store/tunes.ts';
import type { DifficultyId } from '../types.ts';
import { button } from '../ui/controls.ts';
import { h } from '../ui/dom.ts';
import { playScreen } from './play.ts';

const WAIT_MS = 8000;
const TICK_MS = 250;

/** The queue on the results screen: loads the next song while the results are read, then goes on by itself. */
export function upNext(run: Run, difficulty: DifficultyId): { el: HTMLElement; next(): boolean; enter(): void; leave(): void } | null {
  if (!run.queue?.length) return null;
  let queue = run.queue;
  let song: Song | null = null;
  let left = WAIT_MS;
  let going = false;
  let timer = 0;
  const loading = new AbortController();

  const title = h('b', null, '…');
  const skipped = h('p', { class: 'hint' });
  const when = h('p', { class: 'hint num', 'aria-hidden': 'true' });
  const bar = h('i');
  const track = h('div', { class: 'up-next-bar', 'aria-hidden': 'true' }, bar);
  const nextButton = button('Play next', () => next(), { kind: 'note', hint: 'Enter' });
  const stopButton = button('Stop', () => stop());
  const el = h(
    'section',
    { class: 'up-next', 'aria-label': 'Up next' },
    h('div', { role: 'status' }, h('p', { class: 'hint' }, 'Up next'), h('p', null, title), skipped),
    track,
    when,
    h('div', { class: 'row' }, nextButton, stopButton),
  );

  const leaveNow = (): void => {
    if (!song) return;
    const next = anew(run);
    go(playScreen(song, difficulty, { ...next, mode: tunedMode(song.meta.id, next.mode), queue }));
  };
  /** When the song is not ready yet, it starts as soon as it is. */
  function next(): void {
    going = true;
    when.textContent = 'Getting it ready';
    leaveNow();
  }
  function stop(): void {
    clearInterval(timer);
    going = false;
    track.hidden = stopButton.hidden = true;
    when.textContent = '';
    nextButton.focus();
  }
  function tick(): void {
    // Nobody is watching, or something is open on top of the results.
    if (document.hidden || document.querySelector('dialog[open]')) return;
    left -= TICK_MS;
    bar.style.transform = `scaleX(${1 - left / WAIT_MS})`;
    when.textContent = `Starts in ${Math.max(1, Math.ceil(left / 1000))} s`;
    if (left > 0) return;
    clearInterval(timer);
    next();
  }

  /** Songs that are gone are skipped, and named. */
  async function find(): Promise<void> {
    const saved = new Map((await listTracks()).map((t) => [t.meta.id, t.meta.title]));
    const gone: string[] = [];
    while (queue.length && !loading.signal.aborted) {
      const [id, ...rest] = queue;
      queue = rest;
      if (saved.has(id)) {
        title.textContent = saved.get(id)!;
        try {
          song = await loadSong({ kind: 'saved', id }, () => {}, loading.signal);
          if (going) leaveNow();
          return;
        } catch {
          if (loading.signal.aborted) return;
        }
      }
      gone.push(saved.get(id) ?? [...favorites(), ...playlists().flatMap((l) => l.songs)].find((s) => s.id === id)?.title ?? 'A song');
      skipped.textContent = `Skipped ${gone.join(', ')}: no longer saved`;
    }
    stop();
    nextButton.hidden = true;
    title.textContent = 'That was the last song';
  }

  return {
    el,
    /** False when nothing is left. */
    next() {
      if (!nextButton.hidden) next();
      return !nextButton.hidden;
    },
    enter() {
      timer = window.setInterval(tick, TICK_MS);
      void find();
    },
    leave() {
      clearInterval(timer);
      loading.abort();
    },
  };
}
