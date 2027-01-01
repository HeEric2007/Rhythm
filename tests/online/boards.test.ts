import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Song } from '../../src/app/song.ts';
import { freshStorage } from '../store/fake.ts';
import { makeChart, play } from './fake-run.ts';

const chart = makeChart(1, 60);
const song = (id: string): Song => ({ meta: { id, title: 'Song' }, beatmap: { version: 3, charts: { hard: chart } } }) as unknown as Song;
const fetched: { method: string; path: string }[] = [];
let answer: () => Response | Promise<Response>;

beforeEach(() => {
  vi.stubEnv('VITE_ONLINE_URL', 'http://online.test');
  vi.useFakeTimers();
  const saved = freshStorage();
  saved.set('rhythm.online', JSON.stringify({ id: 'me', secret: 's', name: 'Mika' }));
  vi.stubGlobal('document', { documentElement: { classList: { contains: () => false } } });
  fetched.length = 0;
  answer = () => Response.json({ place: 4, total: 37, score: 700_000, apart: false });
  vi.stubGlobal('fetch', async (url: string, { method }: RequestInit) => {
    fetched.push({ method: method!, path: url.replace('http://online.test', '') });
    return answer();
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const load = () => import('../../src/online/boards.ts');
const run = (id: string, seed = 1, wild = 40) => {
  const { result, replay } = play(chart, { seed, wild });
  return [song(id), { ...result, trackId: id, score: 700_000 }, { record: { scores: new Uint32Array(1), replay } }] as const;
};

describe('sending runs', () => {
  it('happens once for a run, and not for one the server has a better one of', async () => {
    const { sendRun } = await load();
    const args = run('demo');
    expect(await sendRun(...args)).toMatchObject({ place: 4 });
    expect(await sendRun(...args)).toMatchObject({ place: 4 });
    const [s, result, r] = run('demo');
    expect(await sendRun(s, { ...result, score: 650_000 }, r)).toBeNull();
    expect(fetched).toEqual([{ method: 'POST', path: '/scores' }]);
    await sendRun(s, { ...result, score: 710_000 }, r);
    expect(fetched).toHaveLength(2);
  });

  it('only for songs that everyone has, and runs that count', async () => {
    const { isRanked } = await load();
    const [, result, r] = run('demo');
    expect(isRanked(song('demo'), result, r)).toBe(true);
    for (const id of ['file:0123456789abcdef', 'demo#1a2b3c4d', 'yt:aqz-KE-bpKQ#1a2b3c4d']) expect(isRanked(song(id), result, r), id).toBe(false);
    expect(isRanked(song('demo'), result, { ...r, failed: true })).toBe(false);
    expect(isRanked(song('demo'), { ...result, mode: { mods: [], rate: 0.9, seed: 0, tune: null } }, r)).toBe(false);
    expect(isRanked(song('demo'), result, { record: { scores: new Uint32Array(1), replay: null } })).toBe(false);
  });

  it('waits for the next start when the server cannot be reached', async () => {
    const { sendRun, sendWaiting } = await load();
    answer = () => Promise.reject(new TypeError('offline'));
    await expect(sendRun(...run('demo'))).rejects.toThrow('could not be reached');
    answer = () => Response.json({ place: 1, total: 1, score: 700_000, apart: false });
    const sending = sendWaiting();
    await vi.advanceTimersByTimeAsync(5000);
    await sending;
    expect(fetched).toHaveLength(2);
    await sendWaiting();
    expect(fetched).toHaveLength(2);
  });

  it('does not try again what the server does not want', async () => {
    const { sendRun, sendWaiting } = await load();
    answer = () => Response.json({ error: { code: 'refused', message: 'No.' } }, { status: 422 });
    await expect(sendRun(...run('demo'))).rejects.toThrow('No.');
    await sendWaiting();
    expect(fetched).toHaveLength(1);
  });

  it('reads the same list at most once a minute', async () => {
    const { getBoard } = await load();
    answer = () => Response.json({ rows: [], total: 0, mine: null });
    await getBoard('demo', 'hard', 3);
    await getBoard('demo', 'hard', 3);
    expect(fetched).toEqual([{ method: 'GET', path: '/boards?song=demo&difficulty=hard&version=3&me=me' }]);
    vi.setSystemTime(Date.now() + 61_000);
    await getBoard('demo', 'hard', 3);
    expect(fetched).toHaveLength(2);
  });
});
