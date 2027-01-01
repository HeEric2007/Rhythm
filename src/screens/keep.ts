import { playlists, type SongRef } from '../store/playlists.ts';
import { button } from '../ui/controls.ts';
import { h } from '../ui/dom.ts';
import { starButton } from './library.ts';
import { openSongPlaylists } from './playlists.ts';

/** The star and the playlists of one song. The demo song is always there, so there is nothing to keep. */
export function keepControls(song: SongRef): HTMLElement | null {
  if (song.id === 'demo') return null;
  const where = h('span', { class: 'hint' });
  const paint = (): void => {
    where.textContent = playlists().filter((l) => l.songs.some((s) => s.id === song.id)).map((l) => l.name).join(', ');
  };
  paint();
  return h('div', { class: 'keep' }, starButton(song), button('Playlists', () => openSongPlaylists(song, paint), { kind: 'quiet' }), where);
}
