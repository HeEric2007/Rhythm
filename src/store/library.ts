import type { Beatmap, DifficultyId, TrackMeta } from '../types.ts';
import { DIFFICULTIES } from '../types.ts';
import { keptSongs } from './playlists.ts';

export interface SavedTrack {
  meta: TrackMeta;
  blob: Blob;
  beatmap: Beatmap;
}

/** What a song list needs, without the audio and the notes. */
export interface LibraryEntry {
  meta: TrackMeta;
  mapVersion: number;
  bpm: number;
  previewAt: number;
  energy: number[];
  stars: Record<DifficultyId, number>;
  addedAt: number;
  playedAt: number;
}

interface EntryRow extends LibraryEntry {
  id: string;
}

/** The audio is kept as bytes: Blobs in IndexedDB have been unreliable in Safari. */
interface DataRow {
  id: string;
  type: string;
  bytes: ArrayBuffer;
  beatmap: Beatmap;
}

export const MAX_TRACKS = 40;
const DB_NAME = 'rhythm';
const OPEN_TIMEOUT_MS = 4000;

/** Tracks that could not be written to IndexedDB. Lost on reload, but playable. */
const memory = new Map<string, { entry: EntryRow; track: SavedTrack }>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  return (dbPromise ??= new Promise((resolve) => {
    // Some browsers leave the request pending for ever instead of failing it.
    const timer = setTimeout(() => resolve(null), OPEN_TIMEOUT_MS);
    const done = (db: IDBDatabase | null) => {
      clearTimeout(timer);
      resolve(db);
    };
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('entries', { keyPath: 'id' });
        request.result.createObjectStore('data', { keyPath: 'id' });
      };
      request.onerror = () => done(null);
      request.onsuccess = () => {
        const db = request.result;
        db.onclose = () => (dbPromise = null);
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        done(db);
      };
    } catch {
      done(null);
    }
  }));
}

/** Runs `work` in one transaction; resolves with its request's result once committed. */
async function transact<T>(
  mode: IDBTransactionMode,
  work: (entries: IDBObjectStore, data: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T | undefined> {
  const db = await openDb();
  if (!db) throw new Error('IndexedDB is unavailable');
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['entries', 'data'], mode);
    const request = work(tx.objectStore('entries'), tx.objectStore('data'));
    tx.oncomplete = () => resolve(request ? request.result : undefined);
    tx.onabort = () => reject(tx.error ?? new Error('Transaction aborted'));
    tx.onerror = () => reject(tx.error ?? new Error('Transaction failed'));
  });
}

async function quietly<T>(work: Promise<T>, fallback: T): Promise<T> {
  try {
    return await work;
  } catch {
    return fallback;
  }
}

const readEntries = () =>
  quietly(
    transact<EntryRow[]>('readonly', (entries) => entries.getAll()).then((rows) => rows ?? []),
    [],
  );

const newestFirst = (a: LibraryEntry, b: LibraryEntry) => b.playedAt - a.playedAt;

/** Whatever has to make room goes from the end: old songs first, favorites and songs in playlists last. */
function dearestFirst(rows: EntryRow[]): EntryRow[] {
  const kept = keptSongs();
  return rows.sort((a, b) => Number(kept.has(b.id)) - Number(kept.has(a.id)) || newestFirst(a, b));
}

async function removeRows(ids: string[]): Promise<void> {
  if (!ids.length) return;
  await transact('readwrite', (entries, data) => {
    for (const id of ids) {
      entries.delete(id);
      data.delete(id);
    }
  });
}

/** Stores or replaces a track and marks it as just played. Never rejects. */
export async function saveTrack(track: SavedTrack): Promise<void> {
  const { meta, beatmap, blob } = track;
  const now = Date.now();
  const rows = await readEntries();
  const existing = rows.find((r) => r.id === meta.id) ?? memory.get(meta.id)?.entry;
  const entry: EntryRow = {
    id: meta.id,
    meta,
    mapVersion: beatmap.version,
    bpm: beatmap.bpm,
    previewAt: beatmap.previewAt,
    energy: beatmap.energy,
    stars: Object.fromEntries(DIFFICULTIES.map((d) => [d, beatmap.charts[d].stars])) as LibraryEntry['stars'],
    addedAt: existing?.addedAt ?? now,
    playedAt: now,
  };

  const others = dearestFirst(rows.filter((r) => r.id !== meta.id));
  const write = async () => {
    const data: DataRow = { id: meta.id, type: blob.type, bytes: await blob.arrayBuffer(), beatmap };
    await transact('readwrite', (entries, store) => {
      entries.put(entry);
      store.put(data);
    });
    memory.delete(meta.id);
  };

  try {
    await write();
    await quietly(removeRows(others.slice(MAX_TRACKS - 1).map((r) => r.id)), undefined);
  } catch {
    // Most likely the quota: make room by dropping half of the songs, once.
    try {
      if (!others.length) throw new Error('Nothing to evict');
      await removeRows(others.slice(Math.floor(others.length / 2)).map((r) => r.id));
      await write();
    } catch {
      memory.set(meta.id, { entry, track });
      const extra = dearestFirst([...memory.values()].map((m) => m.entry).filter((e) => e.id !== meta.id)).slice(MAX_TRACKS - 1);
      for (const old of extra) memory.delete(old.id);
    }
  }
}

export async function getTrack(id: string): Promise<SavedTrack | null> {
  const kept = memory.get(id);
  if (kept) return kept.track;
  const [entry, data] = await Promise.all([
    quietly(transact<EntryRow>('readonly', (entries) => entries.get(id)), undefined),
    quietly(transact<DataRow>('readonly', (_, store) => store.get(id)), undefined),
  ]);
  if (!entry || !data) return null;
  return { meta: entry.meta, blob: new Blob([data.bytes], { type: data.type }), beatmap: data.beatmap };
}

/** Puts a beatmap with more in it in the place of the one that is stored. Songs that are not in the library stay out. */
export async function updateBeatmap(id: string, beatmap: Beatmap): Promise<void> {
  const kept = memory.get(id);
  if (kept) kept.track.beatmap = beatmap;
  await quietly(
    transact('readwrite', (_, data) => {
      const request = data.get(id) as IDBRequest<DataRow | undefined>;
      request.onsuccess = () => {
        if (request.result) data.put({ ...request.result, beatmap });
      };
    }),
    undefined,
  );
}

/** Most recently played first. */
export async function listTracks(): Promise<LibraryEntry[]> {
  const rows = (await readEntries()).filter((r) => !memory.has(r.id));
  return [...rows, ...[...memory.values()].map((m) => m.entry)]
    .sort(newestFirst)
    .map(({ id: _id, ...entry }) => entry);
}

/** Moves a track to the top of the list. */
export async function touchTrack(id: string): Promise<void> {
  const playedAt = Date.now();
  const kept = memory.get(id);
  if (kept) kept.entry.playedAt = playedAt;
  await quietly(
    transact('readwrite', (entries) => {
      const request = entries.get(id) as IDBRequest<EntryRow | undefined>;
      request.onsuccess = () => {
        if (request.result) entries.put({ ...request.result, playedAt });
      };
    }),
    undefined,
  );
}

export async function removeTrack(id: string): Promise<void> {
  memory.delete(id);
  await quietly(removeRows([id]), undefined);
}
