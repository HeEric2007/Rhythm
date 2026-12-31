import type { IncomingMessage, ServerResponse } from 'node:http';
import { join, resolve } from 'node:path';
import type { TrackEvent } from '../src/types.ts';
import { TrackCache } from './cache.ts';
import { sendFile } from './files.ts';
import { Jobs, readyEvent } from './jobs.ts';
import { RateLimiter, clientKey, proxyHops } from './limits.ts';
import { PROJECT_ROOT, findYtdlp, isVideoId } from './youtube.ts';
import type { FetchOptions } from './youtube.ts';

export interface ApiOptions {
  cacheDir: string;
  cacheMaxBytes: number;
  maxDurationS: number;
  concurrency: number;
  maxQueued: number;
  /** New downloads per address in ten minutes. */
  rateLimit: number;
  trustProxyHops: number;
  heartbeatMs: number;
  graceMs: number;
  /** Replaces the thumbnail download in tests. */
  fetchArt?: FetchOptions['fetchArt'];
}

export interface Api {
  handler: (req: IncomingMessage, res: ServerResponse, next: () => void) => void;
  /** Cancels all downloads and ends all event streams. */
  close: () => Promise<void>;
}

const RATE_WINDOW_MS = 10 * 60_000;
const IMMUTABLE = 'public, max-age=31536000, immutable';

function envNumber(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return process.env[name] && Number.isFinite(value) && value > 0 ? value : fallback;
}

export function optionsFromEnv(): ApiOptions {
  return {
    cacheDir: process.env.CACHE_DIR ? resolve(process.env.CACHE_DIR) : join(PROJECT_ROOT, '.cache', 'tracks'),
    cacheMaxBytes: envNumber('CACHE_MAX_MB', 2048) * 1024 * 1024,
    maxDurationS: envNumber('MAX_DURATION_S', 600),
    concurrency: envNumber('MAX_DOWNLOADS', 2),
    maxQueued: 6,
    rateLimit: envNumber('RATE_LIMIT', 20),
    trustProxyHops: proxyHops(),
    heartbeatMs: 15_000,
    graceMs: 2000,
  };
}

/** Connect-style handler for /api, used by both the Vite servers and the production server. */
export function createApi(overrides: Partial<ApiOptions> = {}): Api {
  const options = { ...optionsFromEnv(), ...overrides };
  const cache = new TrackCache(options.cacheDir, options.cacheMaxBytes);
  const jobs = new Jobs({ ...options, cache });
  const limiter = new RateLimiter(options.rateLimit, RATE_WINDOW_MS);
  const streams = new Set<ServerResponse>();
  let closed = false;

  async function events(req: IncomingMessage, res: ServerResponse, id: string): Promise<void> {
    // Keeps other websites from making this server download things through a visitor's browser.
    const site = req.headers['sec-fetch-site'];
    if (site && site !== 'same-origin' && site !== 'none') return sendJson(res, 403, { error: 'Forbidden' });

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();
    let unsubscribe = () => {};
    const heartbeat = setInterval(() => res.write(': ping\n\n'), options.heartbeatMs);
    streams.add(res);
    res.on('close', () => {
      clearInterval(heartbeat);
      streams.delete(res);
      unsubscribe();
    });

    const send = (event: TrackEvent) => {
      if (res.writableEnded || res.destroyed) return;
      res.write(`data: ${JSON.stringify(event)}\n\n`);
      if (event.type !== 'progress') res.end();
    };
    const busy = (message: string) => send({ type: 'error', code: 'busy', message });

    const meta = await cache.get(id);
    if (meta) return send(readyEvent(id, meta));
    if (res.destroyed || res.writableEnded) return;
    if (closed) return busy('The server is restarting. Try again in a moment.');
    if (!jobs.has(id) && findYtdlp()) {
      if (jobs.full) return busy('A lot of songs are loading right now. Try again in a minute.');
      const wait = limiter.take(clientKey(req, options.trustProxyHops));
      if (wait) return busy(`That's a lot of new songs. Try again in ${Math.ceil(wait / 60_000)} min.`);
    }
    unsubscribe = jobs.subscribe(id, send);
  }

  async function route(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return sendJson(res, 405, { error: 'Method not allowed' });
    }
    if (path === '/api/health') return sendJson(res, 200, { ok: true, youtube: findYtdlp() !== null });

    const [, id, resource] = /^\/api\/tracks\/([^/]+)\/(events|audio|art)$/.exec(path) ?? [];
    if (!id) return sendJson(res, 404, { error: 'Not found' });
    if (!isVideoId(id)) return sendJson(res, 400, { error: 'Not a video id' });

    if (resource === 'events') {
      if (req.method === 'HEAD') return sendJson(res, 405, { error: 'Method not allowed' });
      return events(req, res, id);
    }
    const found =
      (await cache.get(id)) !== null &&
      (resource === 'audio'
        ? await sendFile(req, res, cache.audioPath(id), { 'Content-Type': 'audio/mp4', 'Cache-Control': IMMUTABLE })
        : await sendFile(req, res, cache.artPath(id), { 'Content-Type': 'image/jpeg', 'Cache-Control': IMMUTABLE }));
    if (!found) sendJson(res, 404, { error: 'Not found' });
  }

  return {
    handler(req, res, next) {
      const path = (req.url ?? '/').split('?', 1)[0];
      if (path !== '/api' && !path.startsWith('/api/')) return next();
      route(req, res, path).catch((error) => {
        console.error('[api]', error);
        if (res.headersSent) res.destroy();
        else sendJson(res, 500, { error: 'Internal error' });
      });
    },
    async close() {
      closed = true;
      const done = jobs.close();
      for (const res of streams) res.end();
      await done;
    },
  };
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}
