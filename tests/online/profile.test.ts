import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProfileChange, PublicProfile } from '../../src/online/protocol.ts';
import { freshStorage } from '../store/fake.ts';

const me = { id: 'aaaaaaaaaa', secret: '2'.repeat(32), name: 'Mika' };
const mine = { name: 'Mika', about: 'Hi', accent: '#ffb938', picture: 'cat', banner: 'waves', bests: null };
let saved: Map<string, string>;
let asked: string[];
let sent: ProfileChange[];
/** The server's side of the profile. */
let there: PublicProfile;
let down = false;

beforeEach(() => {
  vi.stubEnv('VITE_ONLINE_URL', 'http://online.test');
  saved = freshStorage();
  saved.set('rhythm.online', JSON.stringify(me));
  saved.set('rhythm.profile', JSON.stringify(mine));
  there = { id: me.id, level: 1, rating: 0, rank: null, chosen: false, hidden: false, ...mine, bests: [] };
  asked = [];
  sent = [];
  down = false;
  vi.stubGlobal('fetch', async (url: string, { method = 'GET', body }: RequestInit = {}) => {
    const path = url.replace('http://online.test', '');
    asked.push(`${method} ${path}`);
    if (down) throw new TypeError('offline');
    if (path.startsWith('/pictures/')) return new Response(webp(9));
    if (path.startsWith('/players?ids=')) return Response.json([{ id: 'bbbbbbbbbb', name: 'Ben', picture: 'sun', accent: '#ffb938', level: 4 }]);
    if (method === 'GET') return Response.json(path === '/me' ? { id: me.id, name: there.name } : there);
    if (path !== '/me') return Response.json({ path: `/pictures/${path.slice(4)}/new` });
    const change = JSON.parse(body as string) as ProfileChange;
    sent.push(change);
    there = { ...there, ...change, picture: change.picture === 'own' ? 'note' : change.picture, bests: [] };
    return Response.json({ name: there.name, picture: there.picture, banner: there.banner });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const load = async () => ({ ...(await import('../../src/online/profile.ts')), ...(await import('../../src/store/profile.ts')), ...(await import('../../src/store/own-pictures.ts')) });

/** Just enough of a WebP file, see webpSize. */
function webp(seed: number): ArrayBuffer {
  const bytes = new Uint8Array(64);
  bytes.set(new TextEncoder().encode('RIFF'));
  bytes.set(new TextEncoder().encode('WEBPVP8 '), 8);
  const view = new DataView(bytes.buffer);
  view.setUint32(4, 56, true);
  view.setUint32(16, 44, true);
  bytes.set([0x10, 0, 0, 0x9d, 0x01, 0x2a, 0, 1, 0, 1], 20);
  bytes[40] = seed;
  return bytes.buffer;
}

describe('the own profile online', () => {
  it('is sent when it has changed, and only then', async () => {
    const { publishProfile, updateProfile } = await load();
    expect(await publishProfile()).toBeNull();
    await publishProfile();
    expect(asked).toEqual(['PUT /me']);
    updateProfile({ about: 'New' });
    await Promise.all([publishProfile(), publishProfile()]);
    expect(sent.map((s) => s.about)).toEqual(['Hi', 'New']);
  });

  it('is tried again when it could not be sent, and never without an account', async () => {
    const { publishProfile } = await load();
    down = true;
    expect(await publishProfile()).toMatch(/could not be reached/);
    down = false;
    expect(await publishProfile()).toBeNull();
    expect(sent).toHaveLength(1);
    saved.set('rhythm.online', 'null');
    saved.delete('rhythm.online.profile');
    asked = [];
    await publishProfile();
    expect(asked).toEqual([]);
  });

  it('uploads own pictures once, and says nothing about songs from files', async () => {
    const { publishProfile, updateProfile, keepPicture } = await load();
    await keepPicture('picture', webp(1));
    updateProfile({ picture: 'own', bests: ['file:0123456789abcdef|hard', 'demo|easy', 'yt:aqz-KE-bpKQ#1a2b3c4d|hard'] });
    await publishProfile();
    expect(asked).toEqual(['PUT /me', 'PUT /me/picture']);
    expect(sent[0]).toMatchObject({ picture: 'own', bests: ['demo|easy'] });
    updateProfile({ bests: ['file:0123456789abcdef|hard'] });
    await publishProfile();
    expect(sent[1].bests).toBeNull();
    await keepPicture('picture', new Uint8Array([137, 80, 78, 71]).buffer);
    await publishProfile();
    expect(sent[2].picture).toBe('note');
  });

  it('follows changes from another computer, but not over new ones here', async () => {
    const { getOwnPlayer, publishProfile, updateProfile, getProfile } = await load();
    await publishProfile();
    there = { ...there, name: 'Mika 2', about: 'From there', picture: '/pictures/aaaaaaaaaa/picture/0' };
    await getOwnPlayer();
    expect(getProfile()).toMatchObject({ name: 'Mika 2', about: 'From there', picture: 'own', banner: 'waves' });
    expect(JSON.parse(saved.get('rhythm.online')!)).toMatchObject({ name: 'Mika 2' });
    expect(sent).toHaveLength(1);
    await getOwnPlayer();
    expect(sent).toHaveLength(1);
    updateProfile({ about: 'From here' });
    await getOwnPlayer();
    expect(getProfile().about).toBe('From here');
    expect(there.about).toBe('From here');
  });

  it('keeps its text here while it is hidden from others', async () => {
    const { getOwnPlayer, publishProfile, getProfile } = await load();
    await publishProfile();
    there = { ...there, about: '', picture: 'note', hidden: true };
    await getOwnPlayer();
    expect(getProfile()).toMatchObject({ about: 'Hi', picture: 'cat' });
  });

  it('comes along with an account code', async () => {
    const { useAccountCode, accountCode, getProfile, publishProfile } = await load();
    saved.set('rhythm.online', 'null');
    await expect(useAccountCode('hello')).rejects.toThrow(/not an account code/);
    there = { ...there, name: 'Other me', picture: '/pictures/aaaaaaaaaa/picture/0', chosen: true, bests: [{ song: 'demo', difficulty: 'hard' } as PublicProfile['bests'][0]] };
    await useAccountCode(` ${accountCode(me)}\n`);
    expect(getProfile()).toMatchObject({ name: 'Other me', picture: 'own', bests: ['demo|hard'] });
    await publishProfile();
    expect(sent).toEqual([]);
  });
});

it('asks for many players at once', async () => {
  const { getCard } = await load();
  const [a, b] = await Promise.all([getCard('cccccccccc'), getCard('bbbbbbbbbb'), getCard('bbbbbbbbbb')]);
  expect([a, b?.name]).toEqual([null, 'Ben']);
  await getCard('bbbbbbbbbb');
  expect(asked).toEqual(['GET /players?ids=bbbbbbbbbb,cccccccccc']);
});
