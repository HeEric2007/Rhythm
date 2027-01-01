import type { LibraryEntry } from './library.ts';
import type { SongOrder } from './playlists.ts';

const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function matches(query: string, { title, artist }: { title: string; artist?: string }): boolean {
  const text = plain(`${title} ${artist ?? ''}`);
  return plain(query).split(/\s+/).every((word) => text.includes(word));
}

export function sortSongs(songs: LibraryEntry[], order: SongOrder, stars: (song: LibraryEntry) => number): LibraryEntry[] {
  if (order === 'name') return [...songs].sort((a, b) => a.meta.title.localeCompare(b.meta.title, undefined, { numeric: true, sensitivity: 'base' }));
  return order === 'stars' ? [...songs].sort((a, b) => stars(a) - stars(b)) : songs;
}

export function shuffled<T>(items: readonly T[], random = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const k = Math.floor(random() * (i + 1));
    [out[i], out[k]] = [out[k], out[i]];
  }
  return out;
}
