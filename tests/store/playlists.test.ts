import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRng } from '../../src/analysis/util.ts';
import type { LibraryEntry } from '../../src/store/library.ts';
import { matches, shuffled, sortSongs } from '../../src/store/songlist.ts';
import { freshStorage } from './fake.ts';

let saved: Map<string, string>;
beforeEach(() => void (saved = freshStorage()));
const load = () => import('../../src/store/playlists.ts');
const song = (id: string) => ({ id, title: `Song ${id}` });

describe('playlists', () => {
  it('keeps favorites and lists in order', async () => {
    const s = await load();
    s.toggleFavorite(song('a'));
    s.toggleFavorite(song('b'));
    s.toggleFavorite(song('a'));
    expect(s.favorites()).toEqual([song('b')]);
    const { id } = s.addPlaylist('  Late \n night ')!;
    for (const x of 'abc') s.toggleInPlaylist(id, song(x));
    s.moveInPlaylist(id, 'c', -1);
    s.moveInPlaylist(id, 'a', -1);
    expect(s.playlist(id)).toEqual({ id, name: 'Late night', songs: ['a', 'c', 'b'].map(song) });
    s.renamePlaylist(id, '   ');
    expect(s.playlist(id)!.name).toBe('Late night');
    expect([...s.keptSongs()].sort()).toEqual(['a', 'b', 'c']);
    s.forgetSong('b');
    expect(s.favorites()).toEqual([]);
    expect(s.playlist(id)!.songs.map((x) => x.id)).toEqual(['a', 'c']);
    s.removePlaylist(id);
    expect(s.playlists()).toEqual([]);
  });

  it('limits how many lists there are and cleans up storage', async () => {
    saved.set('rhythm.playlists', JSON.stringify({ order: 'x', favorites: [null, { id: 4 }, { id: 'a' }, { id: 'a', title: 'A' }], lists: [7, { id: 'l', name: 9, songs: 'no' }] }));
    const s = await load();
    expect(s.favorites()).toEqual([{ id: 'a', title: 'A' }]);
    expect(s.playlists()).toEqual([{ id: 'l', name: 'Playlist', songs: [] }]);
    expect(s.getOrder()).toBe('recent');
    for (let i = 1; i < 50; i++) expect(s.addPlaylist('x')).not.toBeNull();
    expect(s.addPlaylist('x')).toBeNull();
  });
});

describe('the list of songs', () => {
  const entry = (title: string, artist: string, easy: number) => ({ meta: { id: title, title, artist }, stars: { easy } }) as unknown as LibraryEntry;
  const all = [entry('Zoë 10', 'B', 2), entry('zoe 9', 'C', 3), entry('Alpha', 'Beyoncé', 1)];

  it('finds words in any order, without accents and capitals', () => {
    const found = (q: string) => all.filter((e) => matches(q, e.meta)).map((e) => e.meta.title);
    expect(found('')).toHaveLength(3);
    expect(found('ZOE')).toEqual(['Zoë 10', 'zoe 9']);
    expect(found('beyonce al')).toEqual(['Alpha']);
    expect(found('zoe beyonce')).toEqual([]);
  });

  it('sorts by name and stars, and shuffles without losing any', () => {
    const names = (order: 'recent' | 'name' | 'stars') => sortSongs(all, order, (e) => e.stars.easy).map((e) => e.meta.title);
    expect(names('recent')).toEqual(['Zoë 10', 'zoe 9', 'Alpha']);
    expect(names('name')[0]).toBe('Alpha');
    expect(names('stars')).toEqual(['Alpha', 'Zoë 10', 'zoe 9']);
    const mixed = shuffled([1, 2, 3, 4, 5, 6], createRng(1));
    expect(mixed).not.toEqual([1, 2, 3, 4, 5, 6]);
    expect([...mixed].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe('a full library', () => {
  const track = (id: string) => ({
    meta: { id, title: id, artist: '', durationMs: 1000, art: null },
    blob: new Blob(['audio']),
    beatmap: { version: 3, bpm: 120, previewAt: 5, energy: [], charts: { easy: { stars: 1 }, normal: { stars: 2 }, hard: { stars: 3 }, expert: { stars: 4 } } } as never,
  });

  it('lets favorites and songs in playlists go last', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1000 });
    const { saveTrack, getTrack, listTracks, MAX_TRACKS } = await import('../../src/store/library.ts');
    const s = await load();
    s.toggleFavorite(song('t0'));
    s.toggleInPlaylist(s.addPlaylist('x')!.id, song('t1'));
    for (let i = 0; i < MAX_TRACKS + 3; i++) {
      vi.setSystemTime(2000 + i);
      await saveTrack(track(`t${i}`));
    }
    vi.useRealTimers();
    expect(await listTracks()).toHaveLength(MAX_TRACKS);
    for (const id of ['t0', 't1']) expect(await getTrack(id)).not.toBeNull();
    for (const id of ['t2', 't3', 't4']) expect(await getTrack(id)).toBeNull();
  });
});
