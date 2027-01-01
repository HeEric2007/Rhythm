import type { Run } from '../app/run.ts';
import { ON_SITE } from '../app/platform.ts';
import type { Screen } from '../app/nav.ts';
import type { Song, Source } from '../app/song.ts';
import { listTracks, removeTrack, type LibraryEntry } from '../store/library.ts';
import { favorites, forgetSong, getOrder, keptSongs, playlist, playlists, setOrder, toggleFavorite, type SongOrder, type SongRef } from '../store/playlists.ts';
import { bestFor } from '../store/scores.ts';
import { isShared } from '../store/track-id.ts';
import { matches, shuffled, sortSongs } from '../store/songlist.ts';
import { tunedMode } from '../store/tunes.ts';
import { DIFFICULTIES, type PlayResult } from '../types.ts';
import { button, choice, openDialog } from '../ui/controls.ts';
import { h, time } from '../ui/dom.ts';
import { playScreen } from './play.ts';
import { editPlaylist, newPlaylist } from './playlists.ts';
import { lastDifficulty } from './song.ts';

/** With fewer songs there is nothing to search, sort or group. */
const ENOUGH = 4;

/** What is shown survives a visit to a song, but not a reload. */
let view = 'all';

/** A song in the list; `entry` is missing when it is in a playlist but no longer saved. */
interface Row {
  song: SongRef;
  entry?: LibraryEntry;
}

export function libraryPanel(load: (source: Source, next?: (song: Song) => Screen) => void, onRemoved: () => void): { el: HTMLElement; refresh(): Promise<void> } {
  let tracks: LibraryEntry[] = [];
  const title = h('h2', { id: 'library-title' }, 'Your songs');
  const views = h('div', { class: 'views' });
  const list = h('ul', null);
  const empty = h('p', { class: 'muted', role: 'status' });
  const search = h('input', { type: 'search', class: 'search', placeholder: 'Search', 'aria-label': 'Search your songs', autocomplete: 'off' });
  search.addEventListener('input', () => showRows());
  const order = h('select', { class: 'order', 'aria-label': 'Sort by' }, h('option', { value: 'recent' }, 'Last played'), h('option', { value: 'name' }, 'Name'), h('option', { value: 'stars' }, 'Stars'));
  order.addEventListener('change', () => {
    setOrder(order.value as SongOrder);
    showRows();
  });
  const playRows = (ids: string[]): void => {
    if (ids.length) load({ kind: 'saved', id: ids[0] }, (song) => playScreen(song, lastDifficulty(), { mode: tunedMode(song.meta.id), queue: ids.slice(1) } satisfies Run));
  };
  const playable = (): string[] => rows().filter((r) => r.entry).map((r) => r.song.id);
  const playAll = button('Play all', () => playRows(playable()));
  const shuffle = button('Shuffle', () => playRows(shuffled(playable())));
  const edit = button('Edit', () => editPlaylist(view, tracks.map((t) => t.meta), show), { kind: 'quiet' });
  const tools = h('div', { class: 'library-tools' }, search, order, h('div', { class: 'row' }, playAll, shuffle, edit));
  const el = h('section', { class: 'library stack-12', 'aria-labelledby': 'library-title', hidden: true }, title, views, tools, list, empty);

  const starsOf = (t: LibraryEntry): number => t.stars[lastDifficulty()];

  function rows(): Row[] {
    const query = tools.hidden ? '' : search.value.trim();
    const byId = new Map(tracks.map((t) => [t.meta.id, t]));
    const all: Row[] =
      view === 'all' || view === 'favorites'
        ? sortSongs(view === 'all' ? tracks : tracks.filter((t) => favorites().some((f) => f.id === t.meta.id)), tools.hidden ? 'recent' : getOrder(), starsOf).map((entry) => ({ song: entry.meta, entry }))
        : (playlist(view)?.songs ?? []).map((song) => ({ song, entry: byId.get(song.id) }));
    return all.filter((r) => matches(query, r.entry?.meta ?? r.song));
  }

  function showRows(): void {
    const shown = rows();
    const count = shown.filter((r) => r.entry).length;
    playAll.disabled = shuffle.disabled = count === 0;
    list.replaceChildren(...shown.map(row));
    empty.textContent = shown.length ? '' : search.value.trim() ? 'Nothing found.' : view === 'favorites' ? 'Tap the star of a song to keep it here.' : 'This playlist is empty. Choose Edit to add songs.';
  }

  function row({ song, entry }: Row): HTMLElement {
    const { id } = song;
    if (!entry) {
      const again = id.startsWith('yt:') && !ON_SITE && !isShared(id);
      const how = isShared(id) ? 'Open its chart file again to play it.' : 'Add the file again to play it.';
      return h(
        'li',
        null,
        h('div', { class: 'track track-gone' }, h('i', { class: 'track-blank' }), h('span', { class: 'track-name' }, h('b', null, song.title), h('span', null, again ? 'No longer saved' : `No longer saved. ${how}`))),
        again ? button('Get it again', () => load({ kind: 'youtube', id: id.slice(3) }), { kind: 'quiet' }) : null,
      );
    }
    const { meta } = entry;
    const best = DIFFICULTIES.map((d) => bestFor(id, d)).reduce<PlayResult | null>((a, b) => (b && (!a || b.score > a.score) ? b : a), null);
    const stars = !tools.hidden && view === 'all' && getOrder() === 'stars' ? `★ ${starsOf(entry).toFixed(1)}` : null;
    const star = starButton(meta, showRows);
    return h(
      'li',
      null,
      h(
        'button',
        { type: 'button', class: 'track', onClick: () => load({ kind: 'saved', id }) },
        meta.art ? h('img', { src: meta.art, alt: '', loading: 'lazy', width: '80', height: '45' }) : h('i', { class: 'track-blank' }),
        h('span', { class: 'track-name' }, h('b', null, meta.title), h('span', { class: 'num' }, [stars, isShared(id) ? 'Shared chart' : null, meta.artist, time(meta.durationMs)].filter(Boolean).join(' · '))),
        best ? h('span', { class: 'track-best', title: `Best: ${best.difficulty}` }, best.grade) : null,
      ),
      tools.hidden ? null : star,
      view === 'all' ? h('button', { type: 'button', class: 'track-remove', 'aria-label': `Remove ${meta.title}`, onClick: () => askToRemove(meta) }, '×') : null,
    );
  }

  function askToRemove(song: SongRef): void {
    const remove = async (): Promise<void> => {
      await removeTrack(song.id);
      forgetSong(song.id);
      await refresh();
      onRemoved();
    };
    if (!keptSongs().has(song.id)) return void remove();
    const dialog = openDialog('Remove this song?', [
      h('p', null, h('b', null, song.title), ' is one of your favorites or in a playlist. It will be taken out of those too.'),
      h('div', { class: 'row' }, button('Remove', () => { dialog.close(); void remove(); }), button('Keep it', () => dialog.close(), { kind: 'note' })),
    ], { class: 'dialog-small' });
  }

  function show(): void {
    const lists = playlists();
    if (view !== 'all' && view !== 'favorites' && !lists.some((l) => l.id === view)) view = 'all';
    const useful = tracks.length >= ENOUGH || lists.length > 0;
    if (!useful) view = 'all';
    views.hidden = !useful;
    tools.hidden = !useful;
    el.hidden = !tracks.length && !lists.length;
    edit.hidden = view === 'all' || view === 'favorites';
    order.hidden = !edit.hidden;
    order.value = getOrder();
    const options = [{ value: 'all', label: 'All' }, { value: 'favorites', label: 'Favorites' }, ...lists.map((l) => ({ value: l.id, label: l.name }))];
    views.replaceChildren(
      choice({ label: 'Show', options, value: view, onChange: (v) => { view = v; showControls(); } }),
      button('New playlist', () => newPlaylist(tracks.map((t) => t.meta), (id) => { view = id ?? view; show(); }), { kind: 'quiet' }),
    );
    showRows();
  }

  /** Without touching the choice itself, which would lose the focus. */
  function showControls(): void {
    edit.hidden = view === 'all' || view === 'favorites';
    order.hidden = !edit.hidden;
    showRows();
  }

  async function refresh(): Promise<void> {
    tracks = (await listTracks()).filter((t) => t.meta.id !== 'demo');
    show();
  }
  return { el, refresh };
}

export function starButton(song: SongRef, onChange: () => void = () => {}): HTMLButtonElement {
  const paint = (): void => {
    const on = favorites().some((f) => f.id === song.id);
    el.setAttribute('aria-pressed', String(on));
    el.textContent = on ? '★' : '☆';
  };
  const el = h('button', { type: 'button', class: 'star', 'aria-label': `Favorite: ${song.title}`, onClick: () => { toggleFavorite(song); paint(); onChange(); } });
  paint();
  return el;
}
