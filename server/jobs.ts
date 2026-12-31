import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { TrackEvent } from '../src/types.ts';
import type { TrackCache } from './cache.ts';
import { FetchError, NOT_CONFIGURED_MESSAGE, fetchTrack, findYtdlp } from './youtube.ts';
import type { FetchOptions } from './youtube.ts';

export type Listener = (event: TrackEvent) => void;

interface Job {
  id: string;
  listeners: Set<Listener>;
  /** Replayed to listeners that join late. */
  last: TrackEvent;
  abort: AbortController;
  cancelTimer: NodeJS.Timeout | undefined;
}

export interface JobOptions {
  cache: TrackCache;
  concurrency: number;
  maxQueued: number;
  maxDurationS: number;
  /** How long a download survives without listeners, so that a page reload can pick it up. */
  graceMs: number;
  fetchArt?: FetchOptions['fetchArt'];
}

export const readyEvent = (id: string, meta: Extract<TrackEvent, { type: 'ready' }>['meta']): TrackEvent => ({
  type: 'ready',
  meta,
  audioUrl: `/api/tracks/${id}/audio`,
});

/** Downloads, at most one per video and `concurrency` at a time, shared by everyone who waits. */
export class Jobs {
  readonly options: JobOptions;
  #jobs = new Map<string, Job>();
  #queue: Job[] = [];
  #running = new Set<Promise<void>>();

  constructor(options: JobOptions) {
    this.options = options;
  }

  has(id: string): boolean {
    return this.#jobs.has(id);
  }

  get full(): boolean {
    return this.#running.size >= this.options.concurrency && this.#queue.length >= this.options.maxQueued;
  }

  /** Joins or starts the download. The listener gets a `ready` or `error` event last. */
  subscribe(id: string, listener: Listener): () => void {
    let job = this.#jobs.get(id);
    if (!job) {
      job = {
        id,
        listeners: new Set(),
        last: { type: 'progress', phase: 'lookup', ratio: 0 },
        abort: new AbortController(),
        cancelTimer: undefined,
      };
      this.#jobs.set(id, job);
      this.#queue.push(job);
      this.#next();
    }
    clearTimeout(job.cancelTimer);
    job.listeners.add(listener);
    listener(job.last);
    const joined = job;
    return () => {
      if (!joined.listeners.delete(listener) || joined.listeners.size || this.#jobs.get(id) !== joined) return;
      joined.cancelTimer = setTimeout(() => this.#cancel(joined), this.options.graceMs);
    };
  }

  /** Stops everything and waits until the child processes are gone. */
  async close(): Promise<void> {
    for (const job of [...this.#jobs.values()]) this.#cancel(job);
    await Promise.all(this.#running);
  }

  #cancel(job: Job): void {
    clearTimeout(job.cancelTimer);
    this.#queue = this.#queue.filter((j) => j !== job);
    this.#jobs.delete(job.id);
    job.abort.abort();
  }

  #emit(job: Job, event: TrackEvent): void {
    job.last = event;
    for (const listener of [...job.listeners]) listener(event);
  }

  #next(): void {
    while (this.#running.size < this.options.concurrency) {
      const job = this.#queue.shift();
      if (!job) return;
      const run = this.#run(job).finally(() => {
        this.#running.delete(run);
        this.#next();
      });
      this.#running.add(run);
    }
  }

  async #run(job: Job): Promise<void> {
    const { cache, maxDurationS, fetchArt } = this.options;
    let dir: string | undefined;
    let result: TrackEvent;
    try {
      const ytdlp = findYtdlp();
      if (!ytdlp) throw new FetchError('not_configured', NOT_CONFIGURED_MESSAGE);
      dir = await cache.tempDir();
      const ytdlpCacheDir = join(cache.dir, 'yt-dlp');
      await mkdir(ytdlpCacheDir, { recursive: true });
      const track = await fetchTrack(job.id, {
        dir,
        ytdlp,
        ytdlpCacheDir,
        maxDurationS,
        signal: job.abort.signal,
        fetchArt,
        onProgress: ({ phase, ratio }) => this.#emit(job, { type: 'progress', phase, ratio }),
      });
      result = readyEvent(job.id, await cache.commit(job.id, track, dir));
    } catch (error) {
      if (!(error instanceof FetchError) && !job.abort.signal.aborted) console.error(`[tracks] ${job.id}:`, error);
      result =
        error instanceof FetchError
          ? { type: 'error', code: error.code, message: error.message }
          : { type: 'error', code: 'failed', message: "The song couldn't be downloaded. Try again." };
    }
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
    clearTimeout(job.cancelTimer);
    // A cancelled job may already have been replaced by a new one for the same id.
    if (this.#jobs.get(job.id) === job) this.#jobs.delete(job.id);
    this.#emit(job, result);
  }
}
