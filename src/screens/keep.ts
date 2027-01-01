import type { Song } from '../app/song.ts';
import { playlists } from '../store/playlists.ts';
import { isShared } from '../store/track-id.ts';
import { button } from '../ui/controls.ts';
import { h } from '../ui/dom.ts';
import { starButton } from './library.ts';
import { openSongPlaylists } from './playlists.ts';
import { openShareChart } from './share.ts';

/** What can be done with a song besides playing it. */
export function keepControls(song: Song): HTMLElement {
  const { meta } = song;
  const where = h('span', { class: 'hint' });
  const paint = (): void => {
    where.textContent = playlists().filter((l) => l.songs.some((s) => s.id === meta.id)).map((l) => l.name).join(', ');
  };
  paint();
  const about = [isShared(meta.id) && 'Shared chart, with scores of its own.', song.notice].filter((t) => t);
  // The demo song is always there, so there is nothing to keep.
  const keep = meta.id === 'demo' ? [] : [starButton(meta), button('Playlists', () => openSongPlaylists(meta, paint), { kind: 'quiet' })];
  return h('div', { class: 'stack-8' }, about.length ? h('p', { class: 'hint' }, about.join(' ')) : null, h('div', { class: 'keep' }, keep, button('Share chart', () => openShareChart(song), { kind: 'quiet' }), where));
}
