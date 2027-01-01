import { addPlaylist, MAX_NAME, moveInPlaylist, playlist, playlists, removePlaylist, renamePlaylist, toggleInPlaylist, type SongRef } from '../store/playlists.ts';
import type { TrackMeta } from '../types.ts';
import { button, openDialog, toggle } from '../ui/controls.ts';
import { h } from '../ui/dom.ts';

const nextName = (): string => {
  const taken = new Set(playlists().map((l) => l.name));
  let n = 1;
  while (taken.has(`Playlist ${n}`)) n++;
  return `Playlist ${n}`;
};

/** Opens the editor on a new list. One that is left empty under its first name was not wanted. */
export function newPlaylist(songs: TrackMeta[], onClose: (id: string | null) => void): void {
  const made = addPlaylist(nextName());
  if (!made) return void openDialog('That is a lot of playlists', [h('p', null, 'Delete one you no longer need to make room for another.')], { class: 'dialog-small' });
  editPlaylist(made.id, songs, () => {
    const now = playlist(made.id);
    const unused = now && !now.songs.length && now.name === made.name;
    if (unused) removePlaylist(made.id);
    onClose(now && !unused ? made.id : null);
  }, 'New playlist');
}

export function editPlaylist(id: string, library: TrackMeta[], onClose: () => void, heading = 'Edit playlist'): void {
  const start = playlist(id);
  if (!start) return;
  const name = h('input', { type: 'text', class: 'search', value: start.name, maxlength: MAX_NAME, autocomplete: 'off' });
  name.addEventListener('input', () => renamePlaylist(id, name.value));
  name.addEventListener('keydown', (e) => e.key === 'Enter' && dialog.close());
  const inside = h('ol', { class: 'pick-list' });
  const outside = h('ul', { class: 'pick-list' });
  const addTitle = h('h3', null, 'Add songs');
  const said = h('p', { class: 'sr-only', role: 'status' });

  const small = (label: string, sign: string, onClick: () => void, disabled = false): HTMLElement =>
    h('button', { type: 'button', class: 'pick', 'aria-label': label, disabled, onClick }, sign);

  function paint(focus?: string): void {
    const songs = playlist(id)?.songs ?? [];
    const act = (work: () => void, say: string, key: string) => (): void => {
      work();
      said.textContent = say;
      paint(key);
    };
    inside.replaceChildren(
      ...songs.map((s, i) =>
        h(
          'li',
          { 'data-song': s.id },
          h('b', null, s.title),
          small(`Move ${s.title} up`, '↑', act(() => moveInPlaylist(id, s.id, -1), `${s.title} is now number ${i}`, s.id), i === 0),
          small(`Move ${s.title} down`, '↓', act(() => moveInPlaylist(id, s.id, 1), `${s.title} is now number ${i + 2}`, s.id), i === songs.length - 1),
          small(`Take out ${s.title}`, '×', act(() => toggleInPlaylist(id, s), `${s.title} taken out`, '')),
        ),
      ),
    );
    const rest = library.filter((m) => !songs.some((s) => s.id === m.id));
    addTitle.hidden = !rest.length;
    outside.replaceChildren(...rest.map((m) => h('li', null, h('span', null, m.title), small(`Add ${m.title}`, '+', act(() => toggleInPlaylist(id, m), `${m.title} added`, 'add')))));
    // The button that was just used is gone, and the keyboard must not lose its place.
    if (focus === undefined) return;
    const row = focus === 'add' ? outside : ([...inside.children].find((li) => (li as HTMLElement).dataset.song === focus) ?? inside);
    (row.querySelector<HTMLElement>('button:not(:disabled)') ?? name).focus();
  }

  const dialog = openDialog(
    heading,
    [
      h('label', { class: 'field' }, 'Name', name),
      h('section', { class: 'stack-8' }, inside, said),
      h('section', { class: 'stack-8' }, addTitle, outside),
      h('div', { class: 'row' }, button('Delete this playlist', () => { removePlaylist(id); dialog.close(); }, { kind: 'quiet' })),
    ],
    { onClose },
  );
  paint();
  name.focus();
  name.select();
}

/** From the song screen: which playlists is this song in? */
export function openSongPlaylists(song: SongRef, onClose: () => void): void {
  const body = h('div', { class: 'stack-8' });
  const name = h('input', { type: 'text', class: 'search', placeholder: 'Name', maxlength: MAX_NAME, 'aria-label': 'Name of a new playlist', autocomplete: 'off' });
  const paint = (): void => body.replaceChildren(...playlists().map((l) => toggle(l.name, l.songs.some((s) => s.id === song.id), () => toggleInPlaylist(l.id, song))));
  const form = h('form', {
    class: 'link-row',
    onSubmit: (e: Event) => {
      e.preventDefault();
      const made = addPlaylist(name.value.trim() || nextName());
      if (made) toggleInPlaylist(made.id, song);
      name.value = '';
      paint();
    },
  }, name, button('Create', () => {}, { type: 'submit' }));
  paint();
  openDialog('Playlists', [body, h('section', { class: 'stack-8' }, h('h3', null, 'New playlist'), form)], { onClose });
}
