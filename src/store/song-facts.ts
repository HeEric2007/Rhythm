import type { Beatmap, TrackMeta } from '../types.ts';
import { DIFFICULTIES } from '../types.ts';
import type { DifficultyId } from '../types.ts';
import type { LibraryEntry } from './library.ts';
import { readJson, writeJson } from './storage.ts';

const KEY = 'rhythm.songs';
const MAX_SONGS = 1000;

/** What a best score needs to be shown with, also after its song has made room for others. */
export interface SongFacts {
  title: string;
  artist: string;
  art: string | null;
  stars: Record<DifficultyId, number>;
}

function sanitize(raw: unknown): SongFacts | null {
  const r = raw as Partial<SongFacts> | null;
  if (!r || typeof r !== 'object' || typeof r.title !== 'string') return null;
  const stars = Object.fromEntries(DIFFICULTIES.map((d) => [d, Math.min(20, Math.max(0, Number(r.stars?.[d]) || 0))])) as SongFacts['stars'];
  return { title: r.title.slice(0, 200), artist: typeof r.artist === 'string' ? r.artist.slice(0, 200) : '', art: typeof r.art === 'string' && r.art.startsWith('/') ? r.art : null, stars };
}

export function songFacts(): Map<string, SongFacts> {
  const raw = readJson(KEY);
  const all = new Map<string, SongFacts>();
  for (const [id, value] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
    const facts = sanitize(value);
    if (facts) all.set(id, facts);
  }
  return all;
}

function remember(songs: [id: string, facts: SongFacts][]): void {
  if (!songs.length) return;
  const all = songFacts();
  for (const [id, facts] of songs) {
    // To the end: what was played longest ago is forgotten first.
    all.delete(id);
    all.set(id, facts);
  }
  writeJson(KEY, Object.fromEntries([...all].slice(-MAX_SONGS)));
}

export const rememberSong = ({ id, title, artist, art }: TrackMeta, { charts }: Beatmap): void =>
  remember([[id, { title, artist, art, stars: Object.fromEntries(DIFFICULTIES.map((d) => [d, charts[d].stars])) as SongFacts['stars'] }]]);

/** Songs that were played before there was this list. */
export function rememberLibrary(entries: LibraryEntry[]): void {
  const known = songFacts();
  remember(entries.filter((e) => !known.has(e.meta.id)).map(({ meta: { id, title, artist, art }, stars }) => [id, { title, artist, art, stars }]));
}
