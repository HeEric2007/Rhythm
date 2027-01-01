import { describe, expect, it } from 'vitest';
import type { Account, Board, Place, Ranking } from '../../src/online/protocol.ts';
import { packRun } from '../../src/online/run.ts';
import type { Chart, PlayMode } from '../../src/types.ts';
import { makeChart, play } from '../../tests/online/fake-run.ts';
import { call, join } from './client.ts';

const chart = makeChart(1, 400);
interface Sent {
  chart?: Chart;
  /** What is claimed to have been played, when that is something else. */
  claimed?: Chart;
  wild?: number;
  skip?: number;
  version?: number;
  mode?: PlayMode;
}
function runOn(song: string, { chart: made = chart, claimed = made, ...how }: Sent = {}) {
  const { replay, result } = play(made, { seed: how.wild, ...how });
  return { bytes: packRun({ song, level: 7, notes: claimed.notes, replay }), score: result.score };
}
const send = (as: Account, bytes: Uint8Array) => call<Place>('POST', '/scores', { as, body: bytes });
const board = async (song: string, me?: Account, version = 3) => (await call<Board>('GET', `/boards?song=${song}&difficulty=hard&version=${version}&me=${me?.id ?? ''}`)).body;
const moved = (by: number, share: number): Chart => ({ ...chart, notes: chart.notes.map((n) => ({ ...n, t: n.t + (Math.round(n.t / 110) % 100 < share * 100 ? by : 0) })) });

describe('leaderboards', () => {
  it('works out the score itself and sorts the best run of everyone', async () => {
    const song = 'yt:board000001';
    const [a, b, c] = [await join('Ada', { picture: 'cat', accent: '#00ff00', level: 5 }), await join('Ben'), await join('Cleo')];
    const [good, fair, poor] = [runOn(song, { wild: 30 }), runOn(song, { wild: 70 }), runOn(song, { wild: 100, skip: 0.2 })];
    expect((await send(b, fair.bytes)).body).toEqual({ place: 1, total: 1, score: fair.score, apart: false });
    expect((await send(a, good.bytes)).body).toEqual({ place: 1, total: 2, score: good.score, apart: false });
    expect((await send(c, poor.bytes)).body).toMatchObject({ place: 3, total: 3 });
    // A worse run changes nothing, and the answer is about the best one.
    expect((await send(a, poor.bytes)).body).toEqual({ place: 1, total: 3, score: good.score, apart: false });

    const list = await board(song, b);
    expect(list.total).toBe(3);
    expect(list.mine).toEqual({ place: 2, total: 3, score: fair.score, apart: false });
    expect(list.rows.map((r) => [r.place, r.name, r.score])).toEqual([[1, 'Ada', good.score], [2, 'Ben', fair.score], [3, 'Cleo', poor.score]]);
    expect(list.rows[0]).toMatchObject({ id: a.id, picture: 'cat', accent: '#00ff00', level: 7, mods: 0, rate: 1 });
    expect(JSON.stringify(list)).not.toContain(a.secret);
    expect((await board('yt:nobody00000')).rows).toEqual([]);
  });

  it('puts players with nearly the same chart on one list, and tells the others', async () => {
    const song = 'yt:groups00001';
    const [a, b, c, d] = await Promise.all(['Ada', 'Ben', 'Cleo', 'Dan'].map((n) => join(n)));
    await send(a, runOn(song).bytes);
    expect((await send(b, runOn(song, { chart: moved(4, 1), wild: 50 }).bytes)).body).toMatchObject({ place: 2, total: 2, apart: false });
    expect((await send(c, runOn(song, { chart: moved(40, 0.03), wild: 60 }).bytes)).body).toMatchObject({ total: 3, apart: false });
    expect((await send(d, runOn(song, { chart: makeChart(2, 400) }).bytes)).body).toMatchObject({ place: 1, total: 1, apart: true });
    const list = await board(song, d);
    expect(list.rows.map((r) => r.name)).toEqual(['Ada', 'Ben', 'Cleo']);
    expect(list.mine).toMatchObject({ place: 1, total: 1, apart: true });
  });

  it('a new kind of chart starts a new list, and then also a lower score counts', async () => {
    const song = 'yt:version0001';
    const [a, b] = [await join('Ada'), await join('Ben')];
    const newer = makeChart(3, 420);
    await send(a, runOn(song, { wild: 20 }).bytes);
    await send(b, runOn(song, { wild: 40 }).bytes);
    const later = runOn(song, { chart: newer, version: 4, wild: 90 });
    expect((await send(a, later.bytes)).body).toEqual({ place: 1, total: 1, score: later.score, apart: false });
    expect((await board(song, a, 4)).rows.map((r) => r.name)).toEqual(['Ada']);
    expect((await board(song, b, 3)).total).toBe(1);
    // A new version that leaves this chart alone goes on with the same list.
    await send(b, runOn(song, { version: 5, wild: 30 }).bytes);
    expect((await board(song, b, 5)).rows.map((r) => r.name)).toEqual(['Ben']);
  });

  it('refuses what cannot have been played like that', async () => {
    const song = 'yt:cheater0001';
    const a = await join('Ada');
    const mode = { mods: [], rate: 1, seed: 0, tune: null } satisfies PlayMode;
    const refused = async (bytes: Uint8Array): Promise<void> => expect((await send(a, bytes)).status).toBe(422);
    await refused(runOn(song, { wild: 0 }).bytes);
    await refused(runOn(song, { mode: { ...mode, rate: 0.75 } }).bytes);
    await refused(runOn(song, { mode: { ...mode, mods: ['nolongs'] } }).bytes);
    await refused(runOn(song, { mode: { ...mode, mods: ['suddendeath'] }, skip: 0.1 }).bytes);
    await refused(runOn(song).bytes.slice(0, -3));
    await refused(runOn('file:0123456789abcdef').bytes);
    await refused(runOn('yt:aaaaaaaaaaa#1a2b3c4d').bytes);
    await refused(new Uint8Array(0));
    await refused(crypto.getRandomValues(new Uint8Array(5000)));
    expect((await send(a, new Uint8Array(500_000))).status).toBe(413);
    expect((await call('POST', '/scores', { body: runOn(song).bytes })).status).toBe(401);
    expect((await board(song)).total).toBe(0);
    // Mods that make it harder are welcome.
    const hard = await send(a, runOn(song, { mode: { ...mode, mods: ['hidden', 'random'], rate: 1.25, seed: 7 } }).bytes);
    expect(hard.status).toBe(200);
    expect((await board(song)).rows[0]).toMatchObject({ mods: 0b1001, rate: 1.25 });
  });

  it('ranks players by what their best runs are worth', async () => {
    const [a, b] = [await join('Rank one'), await join('Rank two')];
    for (const song of ['yt:ranking0001', 'yt:ranking0002', 'yt:ranking0003']) await send(a, runOn(song, { wild: 30 }).bytes);
    await send(b, runOn('yt:ranking0001', { wild: 31 }).bytes);
    const { rows, mine, total } = (await call<Ranking>('GET', `/ranking?me=${b.id}`)).body;
    const [one, two] = [a, b].map((p) => rows.find((r) => r.id === p.id)!);
    expect(one.place).toBeLessThan(two.place);
    expect(one.rating).toBeGreaterThan(2.5 * two.rating);
    expect(mine).toEqual({ place: two.place, rating: two.rating });
    expect(total).toBeGreaterThanOrEqual(rows.length);
  });

  it('refuses boards that cannot exist', async () => {
    expect((await call('GET', '/boards?song=file:1&difficulty=hard&version=3')).status).toBe(400);
    expect((await call('GET', "/boards?song=demo&difficulty=hard'--&version=3")).status).toBe(400);
  });
});
