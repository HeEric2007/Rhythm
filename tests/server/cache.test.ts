import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { TrackCache } from '../../server/cache.ts';

const [A, B, C] = ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc'];
let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'rhythm-cache-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function add(cache: TrackCache, id: string, bytes = 1000) {
  const temp = await cache.tempDir();
  const audioPath = join(temp, 'audio.m4a');
  await writeFile(audioPath, Buffer.alloc(bytes));
  await cache.commit(id, { title: id, artist: '', durationMs: 1, audioPath, artPath: null }, temp);
}
/** Pretends that the track was last used `minutes` ago. */
async function age(id: string, minutes: number) {
  const then = new Date(Date.now() - minutes * 60_000);
  for (const ext of ['json', 'm4a']) await utimes(join(dir, `${id}.${ext}`), then, then);
}
const files = () => readdirSync(dir).filter((n) => !n.startsWith('tmp-')).sort();

it('evicts the least recently used track, and survives a restart', async () => {
  const first = new TrackCache(dir, 2500);
  await add(first, A);
  await add(first, B);
  await age(A, 20);
  await age(B, 10);

  const second = new TrackCache(dir, 2500);
  expect((await second.get(A))?.title).toBe(A);
  await add(second, C);
  expect(files()).toEqual([`${A}.json`, `${A}.m4a`, `${C}.json`, `${C}.m4a`]);
  expect(await second.get(B)).toBeNull();
});

it('keeps the newest track even if it is larger than the cache', async () => {
  const cache = new TrackCache(dir, 100);
  await add(cache, A);
  expect(await cache.get(A)).not.toBeNull();
});

it('treats a track without metadata, or with the wrong id, as missing', async () => {
  const cache = new TrackCache(dir, 1e9);
  await add(cache, A);
  await writeFile(cache.audioPath(B), 'x');
  expect(await cache.get(B)).toBeNull();
  await writeFile(join(dir, `${B}.json`), JSON.stringify({ id: `yt:${A}` }));
  expect(await cache.get(B)).toBeNull();
});

it('refuses ids that are not ids', () => {
  const cache = new TrackCache(dir, 1);
  expect(() => cache.audioPath('../../etc/x')).toThrow();
});
