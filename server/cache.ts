import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TrackMeta } from '../src/types.ts';
import { isVideoId } from '../src/store/youtube.ts';
import type { FetchedTrack } from './youtube.ts';

const TEMP_PREFIX = 'tmp-';
const STALE_TEMP_MS = 60 * 60_000;

/**
 * Finished tracks as <id>.m4a, <id>.jpg and <id>.json. The directory itself is the only state, so
 * it survives restarts and can be shared by the dev and production servers. The JSON is written
 * last and marks a track as complete; its modification time is the time of last use.
 */
export class TrackCache {
  readonly dir: string;
  readonly maxBytes: number;
  #ready: Promise<void> | null = null;

  constructor(dir: string, maxBytes: number) {
    this.dir = dir;
    this.maxBytes = maxBytes;
  }

  audioPath(id: string): string {
    return this.#path(id, 'm4a');
  }

  artPath(id: string): string {
    return this.#path(id, 'jpg');
  }

  #path(id: string, ext: string): string {
    if (!isVideoId(id)) throw new Error('Invalid video id');
    return join(this.dir, `${id}.${ext}`);
  }

  /** Marks the track as used. */
  async get(id: string): Promise<TrackMeta | null> {
    const json = this.#path(id, 'json');
    try {
      const [meta, audio] = await Promise.all([
        readFile(json, 'utf8').then((text) => JSON.parse(text) as TrackMeta),
        stat(this.audioPath(id)),
      ]);
      // Ids are case-sensitive, but the file system may not be.
      if (meta.id !== `yt:${id}` || audio.size === 0) return null;
      const now = new Date();
      await utimes(json, now, now).catch(() => {});
      return meta;
    } catch {
      return null;
    }
  }

  /** A private directory on the same volume, so that commit() can rename out of it. */
  async tempDir(): Promise<string> {
    await (this.#ready ??= this.#prepare());
    return mkdtemp(join(this.dir, TEMP_PREFIX));
  }

  async #prepare(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    for (const name of await readdir(this.dir)) {
      if (!name.startsWith(TEMP_PREFIX)) continue;
      const path = join(this.dir, name);
      const info = await stat(path).catch(() => null);
      if (info && Date.now() - info.mtimeMs > STALE_TEMP_MS) await rm(path, { recursive: true, force: true });
    }
  }

  /** Moves a finished download from its temp directory into the cache. */
  async commit(id: string, track: FetchedTrack, tempDir: string): Promise<TrackMeta> {
    const meta: TrackMeta = {
      id: `yt:${id}`,
      title: track.title,
      artist: track.artist,
      durationMs: track.durationMs,
      art: track.artPath ? `/api/tracks/${id}/art` : null,
    };
    const json = join(tempDir, 'meta.json');
    await writeFile(json, JSON.stringify(meta));
    if (track.artPath) await rename(track.artPath, this.artPath(id));
    await rename(track.audioPath, this.audioPath(id));
    await rename(json, this.#path(id, 'json'));
    await this.evict(id);
    return meta;
  }

  /** Deletes the least recently used tracks until the cache fits, but never `keep`. */
  async evict(keep?: string): Promise<void> {
    const tracks = new Map<string, { bytes: number; usedAt: number }>();
    for (const name of await readdir(this.dir)) {
      const match = /^([\w-]{11})\.(m4a|jpg|json)$/.exec(name);
      const info = match && (await stat(join(this.dir, name)).catch(() => null));
      if (!info) continue;
      const track = tracks.get(match[1]) ?? { bytes: 0, usedAt: 0 };
      track.bytes += info.size;
      track.usedAt = Math.max(track.usedAt, info.mtimeMs);
      tracks.set(match[1], track);
    }

    let total = 0;
    for (const track of tracks.values()) total += track.bytes;
    const oldestFirst = [...tracks].sort((a, b) => a[1].usedAt - b[1].usedAt);
    for (const [id, track] of oldestFirst) {
      if (total <= this.maxBytes) break;
      if (id === keep) continue;
      for (const ext of ['json', 'm4a', 'jpg']) await rm(this.#path(id, ext), { force: true });
      total -= track.bytes;
    }
  }
}
