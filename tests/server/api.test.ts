import type { SpawnOptions } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import type { IncomingHttpHeaders, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackEvent } from '../../src/types.ts';
import { createApi } from '../../server/api.ts';
import type { Api, ApiOptions } from '../../server/api.ts';

// Windows starts only real programs, not scripts, so there the stand-in for yt-dlp is given to Node.
vi.mock('node:child_process', async (original) => {
  const real = await original<typeof import('node:child_process')>();
  if (process.platform !== 'win32') return real;
  const spawn = (file: string, args: string[], options: SpawnOptions) =>
    file.endsWith('.mjs') ? real.spawn(process.execPath, [file, ...args], options) : real.spawn(file, args, options);
  return { ...real, spawn };
});

const SONG = 'songAAAAAAA';
let dir: string;
let log: string;
let api: Api;
let server: Server;
let port: number;

async function start(overrides: Partial<ApiOptions> = {}): Promise<void> {
  api = createApi({
    cacheDir: join(dir, 'cache'),
    graceMs: 40,
    fetchArt: async (_id, into) => {
      const path = join(into, 'art.jpg');
      await writeFile(path, 'jpeg');
      return path;
    },
    ...overrides,
  });
  server = createServer((req, res) => api.handler(req, res, () => res.writeHead(418).end()));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  port = (server.address() as AddressInfo).port;
}

async function stop(): Promise<void> {
  await api.close();
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rhythm-api-'));
  log = join(dir, 'log');
  vi.stubEnv('YTDLP_PATH', join(import.meta.dirname, 'fake-ytdlp.mjs'));
  vi.stubEnv('FAKE_LOG', log);
  await start();
});

afterEach(async () => {
  await stop();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

/** Raw request: fetch() would normalise "..", and hides Content-Length on HEAD. */
function get(path: string, headers: Record<string, string> = {}, method = 'GET') {
  return new Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, headers, method }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function events(id: string, headers?: Record<string, string>): Promise<TrackEvent[]> {
  const { body } = await get(`/api/tracks/${id}/events`, headers);
  return body
    .toString()
    .split('\n\n')
    .filter((block) => block.startsWith('data: '))
    .map((block) => JSON.parse(block.slice(6)) as TrackEvent);
}

const last = async (id: string, headers?: Record<string, string>) => (await events(id, headers)).at(-1);
const started = () =>
  existsSync(log)
    ? readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { id: string; pid: number; args: string[] })
    : [];
const running = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
const leftovers = () => readdirSync(join(dir, 'cache')).filter((name) => name.startsWith('tmp-'));

/** Opens an event stream and returns a function that drops the connection. */
function listen(id: string): Promise<() => void> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: `/api/tracks/${id}/events` }, (res) => {
      res.on('error', () => {});
      res.once('data', () => resolve(() => req.destroy()));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('events', () => {
  it('reports progress, then ready with the metadata', async () => {
    const all = await events(SONG);
    expect(all[0]).toEqual({ type: 'progress', phase: 'lookup', ratio: 0 });
    expect(all).toContainEqual({ type: 'progress', phase: 'lookup', ratio: 1 });
    expect(all).toContainEqual({ type: 'progress', phase: 'download', ratio: 0.5 });
    expect(all.at(-1)).toEqual({
      type: 'ready',
      meta: { id: `yt:${SONG}`, title: 'A Song', artist: 'Someone', durationMs: 90_000, art: `/api/tracks/${SONG}/art` },
      audioUrl: `/api/tracks/${SONG}/audio`,
    });
    expect(leftovers()).toEqual([]);
  });

  it('only ever passes a canonical URL, after --', async () => {
    await events('-rf-rf-rf-r');
    expect(started()[0].args.slice(-2)).toEqual(['--', 'https://www.youtube.com/watch?v=-rf-rf-rf-r']);
    expect(started()[0].args).toContain('--ignore-config');
    expect(started()[0].args).toContain(`node:${process.execPath}`);
  });

  it('shares one download, then answers from the cache, also after a restart', async () => {
    const both = await Promise.all([last(SONG), last(SONG), last(SONG)]);
    expect(both.every((e) => e?.type === 'ready')).toBe(true);
    expect(await events(SONG)).toHaveLength(1);
    await stop();
    await start();
    expect(await events(SONG)).toHaveLength(1);
    expect(started()).toHaveLength(1);
  });

  it.each([
    ['privateAAAA', 'unavailable'],
    ['liveAAAAAAA', 'live'],
    ['longAAAAAAA', 'too_long'],
    ['hugeAAAAAAA', 'too_long'],
  ])('%s fails with %s', async (id, code) => {
    expect(await last(id)).toMatchObject({ type: 'error', code });
    expect(leftovers()).toEqual([]);
  });

  it('explains a missing yt-dlp', async () => {
    vi.stubEnv('YTDLP_PATH', join(dir, 'nothing'));
    expect(await last(SONG)).toMatchObject({ code: 'not_configured', message: expect.stringContaining('npm run setup') });
    expect(JSON.parse((await get('/api/health')).body.toString())).toEqual({ ok: true, youtube: false });
  });

  it('cancels the download when nobody listens any more', async () => {
    const drop = await listen('slowAAAAAAA');
    const drop2 = await listen('slowAAAAAAA');
    await vi.waitFor(() => expect(started()).toHaveLength(1), 5000);
    const { pid } = started()[0];
    drop();
    await new Promise((done) => setTimeout(done, 150));
    expect(running(pid)).toBe(true);
    drop2();
    await vi.waitFor(() => expect(running(pid)).toBe(false), 5000);
    await vi.waitFor(() => expect(leftovers()).toEqual([]), 5000);
  });

  it('kills running downloads on close', async () => {
    await listen('slowAAAAAAA');
    await vi.waitFor(() => expect(started()).toHaveLength(1), 5000);
    await api.close();
    expect(running(started()[0].pid)).toBe(false);
    expect(leftovers()).toEqual([]);
  });

  it('queues beyond the concurrency limit, then says busy', async () => {
    await stop();
    await start({ concurrency: 1, maxQueued: 1 });
    const dropA = await listen('slowAAAAAAA');
    const queued = last(SONG);
    await vi.waitFor(() => expect(started()).toHaveLength(1), 5000);
    expect(await last('songBBBBBBB')).toMatchObject({ code: 'busy' });
    dropA();
    expect(await queued).toMatchObject({ type: 'ready' });
  });

  it('limits new downloads per address, but not cached ones', async () => {
    await stop();
    await start({ rateLimit: 1, trustProxyHops: 1 });
    const from = (ip: string) => ({ 'x-forwarded-for': `6.6.6.6, ${ip}` });
    expect(await last(SONG, from('1.1.1.1'))).toMatchObject({ type: 'ready' });
    expect(await last('songBBBBBBB', from('1.1.1.1'))).toMatchObject({ code: 'busy' });
    expect(await last(SONG, from('1.1.1.1'))).toMatchObject({ type: 'ready' });
    expect(await last('songBBBBBBB', from('2.2.2.2'))).toMatchObject({ type: 'ready' });
  });

  it('sends heartbeats', async () => {
    await stop();
    await start({ heartbeatMs: 10 });
    expect((await get(`/api/tracks/${SONG}/events`)).body.toString()).toContain(': ping\n\n');
  });

  it('refuses requests made by other websites', async () => {
    const res = await get(`/api/tracks/${SONG}/events`, { 'sec-fetch-site': 'cross-site' });
    expect(res.status).toBe(403);
    expect(started()).toEqual([]);
  });
});

describe('audio and art', () => {
  const audio = `/api/tracks/${SONG}/audio`;
  beforeEach(async () => {
    await events(SONG);
  });

  it('serves the whole file with caching headers', async () => {
    const res = await get(audio);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1000);
    expect(res.headers).toMatchObject({
      'content-type': 'audio/mp4',
      'content-length': '1000',
      'accept-ranges': 'bytes',
      'cache-control': expect.stringContaining('immutable'),
    });
    expect((await get(audio, { 'if-none-match': res.headers.etag! })).status).toBe(304);
    const head = await get(audio, {}, 'HEAD');
    expect(head.headers['content-length']).toBe('1000');
    expect(head.body).toHaveLength(0);
  });

  it.each([
    ['bytes=0-99', 'bytes 0-99/1000', 100],
    ['bytes=990-', 'bytes 990-999/1000', 10],
    ['bytes=-5', 'bytes 995-999/1000', 5],
    ['bytes=900-5000', 'bytes 900-999/1000', 100],
  ])('serves %s', async (range, contentRange, length) => {
    const res = await get(audio, { range });
    expect(res.status).toBe(206);
    expect(res.headers['content-range']).toBe(contentRange);
    expect(res.headers['content-length']).toBe(String(length));
    expect(res.body).toHaveLength(length);
    expect(res.body[0]).toBe(Number(/\d+/.exec(contentRange)![0]) % 256);
  });

  it('rejects ranges past the end, and ignores a stale If-Range', async () => {
    const res = await get(audio, { range: 'bytes=1000-' });
    expect(res.status).toBe(416);
    expect(res.headers['content-range']).toBe('bytes */1000');
    expect((await get(audio, { range: 'bytes=0-9', 'if-range': '"old"' })).status).toBe(200);
  });

  it('serves the artwork from the same origin', async () => {
    const res = await get(`/api/tracks/${SONG}/art`);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.body.toString()).toBe('jpeg');
  });
});

describe('routing', () => {
  it.each([
    '/api/tracks/../../../etc/passwd/audio',
    '/api/tracks/..%2f..%2f..%2fetc/audio',
    '/api/tracks/%2e%2e%2fsecret/audio',
    '/api/tracks/...........%00/audio',
    '/api/tracks/.........../audio',
    '/api/tracks/songAAAAAAA%0a/audio',
    '/api/tracks/songAAAAAAA/../../../package.json',
    '/api/tracks/short/events',
    '/api/nothing',
  ])('refuses %s', async (path) => {
    const res = await get(path);
    expect([400, 404]).toContain(res.status);
    expect(res.headers['content-type']).toContain('application/json');
  });

  it('answers 404 for unknown tracks, 405 for writes and leaves other paths alone', async () => {
    expect((await get(`/api/tracks/${SONG}/audio`)).status).toBe(404);
    expect((await get(`/api/tracks/${SONG}/events`, {}, 'POST')).status).toBe(405);
    expect((await get('/apiary')).status).toBe(418);
    expect((await get('/')).status).toBe(418);
  });
});
