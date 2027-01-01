import type { TrackMeta } from '../types.ts';
import { readJson, writeJson } from './storage.ts';

const KEY = 'rhythm.playlists';
const MAX_LISTS = 50;
const MAX_SONGS = 200;
export const MAX_NAME = 40;

/** The title is kept so that a song can still be named when it is no longer saved. */
export type SongRef = Pick<TrackMeta, 'id' | 'title'>;

export interface Playlist {
  id: string;
  name: string;
  songs: SongRef[];
}

export type SongOrder = 'recent' | 'name' | 'stars';

interface Store {
  favorites: SongRef[];
  lists: Playlist[];
  order: SongOrder;
}

function songs(raw: unknown): SongRef[] {
  const all = new Map<string, SongRef>();
  for (const s of Array.isArray(raw) ? (raw as (Partial<SongRef> | null)[]) : []) {
    if (typeof s?.id === 'string' && s.id && s.id.length <= 64) all.set(s.id, { id: s.id, title: typeof s.title === 'string' ? s.title.slice(0, 200) : '' });
  }
  return [...all.values()].slice(0, MAX_SONGS);
}

const cleanName = (raw: unknown): string => (typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME) : '');

function load(): Store {
  const raw = (readJson(KEY) ?? {}) as Partial<Record<keyof Store, unknown>>;
  const lists = new Map<string, Playlist>();
  for (const l of Array.isArray(raw.lists) ? (raw.lists as (Partial<Playlist> | null)[]) : []) {
    if (typeof l?.id === 'string' && l.id && l.id.length <= 64) lists.set(l.id, { id: l.id, name: cleanName(l.name) || 'Playlist', songs: songs(l.songs) });
  }
  return {
    favorites: songs(raw.favorites),
    lists: [...lists.values()].slice(0, MAX_LISTS),
    order: raw.order === 'name' || raw.order === 'stars' ? raw.order : 'recent',
  };
}

function change(work: (store: Store) => void): void {
  const store = load();
  work(store);
  writeJson(KEY, store);
}

const without = (list: SongRef[], id: string): SongRef[] => list.filter((s) => s.id !== id);
const toggled = (list: SongRef[], { id, title }: SongRef): SongRef[] =>
  list.some((s) => s.id === id) ? without(list, id) : [...list, { id, title }].slice(0, MAX_SONGS);

export const favorites = (): SongRef[] => load().favorites;
export const isFavorite = (id: string): boolean => load().favorites.some((s) => s.id === id);
export const toggleFavorite = (song: SongRef): void => change((s) => void (s.favorites = toggled(s.favorites, song)));

export const playlists = (): Playlist[] => load().lists;
export const playlist = (id: string): Playlist | undefined => load().lists.find((l) => l.id === id);

export const getOrder = (): SongOrder => load().order;
export const setOrder = (order: SongOrder): void => change((s) => void (s.order = order));

/** null when there are too many already. */
export function addPlaylist(name: string): Playlist | null {
  let made: Playlist | null = null;
  change((s) => {
    if (s.lists.length >= MAX_LISTS) return;
    made = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, name: cleanName(name) || 'Playlist', songs: [] };
    s.lists.push(made);
  });
  return made;
}

export const removePlaylist = (id: string): void => change((s) => void (s.lists = s.lists.filter((l) => l.id !== id)));

function changeList(id: string, work: (list: Playlist) => void): void {
  change((s) => {
    const list = s.lists.find((l) => l.id === id);
    if (list) work(list);
  });
}

/** An empty name leaves the old one. */
export const renamePlaylist = (id: string, name: string): void => changeList(id, (l) => void (l.name = cleanName(name) || l.name));
export const toggleInPlaylist = (id: string, song: SongRef): void => changeList(id, (l) => void (l.songs = toggled(l.songs, song)));

export function moveInPlaylist(id: string, songId: string, by: 1 | -1): void {
  changeList(id, ({ songs: list }) => {
    const from = list.findIndex((s) => s.id === songId);
    const to = from + by;
    if (from >= 0 && to >= 0 && to < list.length) [list[from], list[to]] = [list[to], list[from]];
  });
}

/** For songs the player removes. Songs that had to make room stay in their lists. */
export function forgetSong(id: string): void {
  change((s) => {
    s.favorites = without(s.favorites, id);
    for (const l of s.lists) l.songs = without(l.songs, id);
  });
}

/** Ids of the songs that should be the last to make room for others. */
export function keptSongs(): Set<string> {
  const { favorites: f, lists } = load();
  return new Set([f, ...lists.map((l) => l.songs)].flat().map((s) => s.id));
}
