import { expect, describe, it } from 'vitest';
import type { Account, Board, PlayerCard, PublicProfile } from '../../src/online/protocol.ts';
import { packRun } from '../../src/online/run.ts';
import { makeChart, play } from '../../tests/online/fake-run.ts';
import { call, join } from './client.ts';
import { URL_BASE } from './server.ts';

const look = { name: 'Mika', about: 'Drums first', accent: '#2fd69a', picture: 'cat', banner: 'waves', level: 12, bests: null };
const profile = async (who: Account): Promise<PublicProfile> => (await call<PublicProfile>('GET', `/players/${who.id}`)).body;
const change = (as: Account, body: object) => call<{ picture: string; banner: string }>('PUT', '/me', { as, body: { ...look, ...body } });

/** The start of a picture is all the server looks at. */
function webp(width: number, height: number, size = 300): Uint8Array {
  const b = new Uint8Array(size);
  b.set(Buffer.from('RIFF'));
  b.set(Buffer.from('WEBPVP8 '), 8);
  const view = new DataView(b.buffer);
  view.setUint32(4, size - 8, true);
  view.setUint32(16, size - 20, true);
  b.set([0x10, 0, 0, 0x9d, 0x01, 0x2a], 20);
  view.setUint16(26, width, true);
  view.setUint16(28, height, true);
  b[40] = width & 255;
  return b;
}

async function score(as: Account, song: string, wild: number, difficulty: 'hard' | 'easy' = 'hard'): Promise<void> {
  const chart = { ...makeChart(9, 200), difficulty };
  expect((await call('POST', '/scores', { as, body: packRun({ song, level: 2, notes: chart.notes, replay: play(chart, { seed: wild, wild }).replay }) })).status).toBe(200);
}

describe('profiles', () => {
  it('show what the player has written, and can be changed', async () => {
    const a = await join('Mika', { picture: 'ghost', accent: '#ff7a59', level: 3 });
    expect(await profile(a)).toEqual({ id: a.id, name: 'Mika', picture: 'ghost', accent: '#ff7a59', level: 3, about: '', banner: 'sunrise', rating: 0, rank: null, bests: [], chosen: false, hidden: false });
    expect((await change(a, {})).body).toMatchObject({ name: 'Mika', picture: 'cat', banner: 'waves' });
    await change(a, { name: 'Mika 2', about: '  Hi\u202e\n there ', level: 5, accent: 'red', picture: '/pictures/x', banner: 7 });
    expect(await profile(a)).toMatchObject({ name: 'Mika 2', about: 'Hi there', level: 12, accent: '#ffb938', picture: 'note', banner: 'sunrise' });
    expect((await change(a, { name: '<' })).status).toBe(400);
    expect((await change(a, { name: ['h1tl', '3r'].join('') })).status).toBe(422);
    expect((await call('PUT', '/me', { body: look })).status).toBe(401);
    expect((await call('GET', '/players/2222222222')).status).toBe(404);
  });

  it('carry pictures, but only real and small ones', async () => {
    const a = await join('Mika');
    expect((await change(a, { picture: 'own', banner: 'own' })).body).toMatchObject({ picture: 'note', banner: 'sunrise' });
    const { body } = await call<{ path: string }>('PUT', '/me/picture', { as: a, body: webp(256, 256) });
    await call('PUT', '/me/banner', { as: a, body: webp(1200, 400, 5000) });
    expect((await profile(a)).picture).toBe(body.path);
    const reply = await fetch(URL_BASE + body.path);
    expect(reply.headers.get('Content-Type')).toBe('image/webp');
    expect(reply.headers.get('Cache-Control')).toContain('immutable');
    expect(reply.headers.get('Cross-Origin-Resource-Policy')).toBe('cross-origin');
    expect(new Uint8Array(await reply.arrayBuffer())).toEqual(webp(256, 256));

    for (const bad of [webp(257, 256), webp(4, 4), new Uint8Array(400), webp(256, 256).slice(0, 200), new TextEncoder().encode('<svg onload=alert(1)>'.repeat(20))]) {
      expect((await call('PUT', '/me/picture', { as: a, body: bad })).status).toBe(422);
    }
    expect((await call('PUT', '/me/picture', { as: a, body: webp(256, 256, 40_002) })).status).toBe(413);
    // Keeping it, a new one, and then a drawn one: old addresses are gone.
    expect((await change(a, { picture: 'own' })).body.picture).toBe(body.path);
    const next = (await call<{ path: string }>('PUT', '/me/picture', { as: a, body: webp(200, 200) })).body.path;
    expect((await fetch(URL_BASE + body.path)).status).toBe(404);
    await change(a, { picture: 'star' });
    expect((await fetch(URL_BASE + next)).status).toBe(404);
  });

  it('have the best scores on them, with titles from YouTube', async () => {
    const a = await join('Mika');
    for (const [song, wild] of [['yt:title000001', 30], ['yt:gone0000001', 50], ['demo', 90]] as const) await score(a, song, wild);
    // Titles are looked up after the answer.
    await expect.poll(async () => (await profile(a)).bests.map((s) => [s.title, s.artist])).toEqual([['Song title000001', 'Band'], ['YouTube song', ''], ['First Light', 'Rhythm']]);
    expect((await profile(a)).rank).toBeGreaterThan(0);
    await change(a, { bests: ['demo|hard', 'yt:title000001|easy', 'file:0123|hard', 'yt:title000001|hard', 7, "x'|hard"] });
    const chosen = await profile(a);
    expect(chosen).toMatchObject({ chosen: true });
    expect(chosen.bests.map((s) => s.song)).toEqual(['demo', 'yt:title000001']);
    await change(a, { bests: [] });
    expect((await profile(a)).bests).toEqual([]);
  });

  it('are hidden after reports from three players', async () => {
    const [a, ...others] = await Promise.all(['Mika', 'One', 'Two', 'Three', 'Four'].map((n) => join(n)));
    const path = (await call<{ path: string }>('PUT', '/me/picture', { as: a, body: webp(256, 256) })).body.path;
    await change(a, { picture: 'own', about: 'Something bad' });
    const report = async (as: Account, reason = 'picture') => (await call('POST', `/players/${a.id}/reports`, { as, body: { reason } })).status;
    expect(await report(a)).toBe(400);
    expect(await report(others[0], 'because')).toBe(400);
    for (const reason of ['picture', 'words', 'picture']) expect(await report(others[0], reason)).toBe(200);
    await report(others[1], 'score');
    await report(others[2]);
    expect(await profile(a)).toMatchObject({ hidden: false, about: 'Something bad', picture: path });
    await report(others[3]);
    expect(await profile(a)).toMatchObject({ hidden: true, about: '', picture: 'note', name: 'Mika' });
    expect((await fetch(URL_BASE + path)).status).toBe(404);
    // A new picture does not get around it.
    const again = (await call<{ path: string }>('PUT', '/me/picture', { as: a, body: webp(100, 100) })).body.path;
    expect((await fetch(URL_BASE + again)).status).toBe(404);
  });

  it('can be asked for by the handful', async () => {
    const [a, b] = [await join('Ada', { picture: 'sun' }), await join('Ben')];
    const cards = (await call<PlayerCard[]>('GET', `/players?ids=${a.id},${b.id},2222222222,drop table`)).body;
    expect(cards.sort((x, y) => (x.name < y.name ? -1 : 1))).toEqual([{ id: a.id, name: 'Ada', picture: 'sun', accent: '#ffb938', level: 1 }, { id: b.id, name: 'Ben', picture: 'note', accent: '#ffb938', level: 1 }]);
    expect((await call('GET', '/players')).body).toEqual([]);
  });

  it('are gone with everything when the player leaves', async () => {
    const [a, b] = [await join('Ada'), await join('Ben')];
    const song = 'yt:leaving0001';
    await score(a, song, 30);
    await score(b, song, 60);
    const path = (await call<{ path: string }>('PUT', '/me/picture', { as: a, body: webp(256, 256) })).body.path;
    await call('POST', `/players/${b.id}/reports`, { as: a, body: { reason: 'words' } });
    expect((await call('DELETE', '/me', { as: a })).status).toBe(200);
    expect((await call('GET', `/players/${a.id}`)).status).toBe(404);
    expect((await call('GET', '/me', { as: a })).status).toBe(401);
    expect((await fetch(URL_BASE + path)).status).toBe(404);
    const board = (await call<Board>('GET', `/boards?song=${song}&difficulty=hard&version=3&me=${b.id}`)).body;
    expect(board).toMatchObject({ total: 1, mine: { place: 1 } });
  });
});
