import { expect, it } from 'vitest';
import type { Account } from '../../src/online/protocol.ts';
import { URL_BASE } from './server.ts';

const post = (body: unknown): Promise<Response> => fetch(`${URL_BASE}/players`, { method: 'POST', body: JSON.stringify(body) });
const me = (bearer: string): Promise<Response> => fetch(`${URL_BASE}/me`, { headers: { Authorization: `Bearer ${bearer}` } });

it('makes a player who only their secret can speak for', async () => {
  const reply = await post({ name: '  Mika   ' });
  expect(reply.status).toBe(201);
  expect(reply.headers.get('Access-Control-Allow-Origin')).toBe('*');
  const a = (await reply.json()) as Account;
  expect(a.name).toBe('Mika');
  expect(await (await me(`${a.id}.${a.secret}`)).json()).toEqual({ id: a.id, name: 'Mika' });
  expect((await me(`${a.id}.${a.secret.replace(/./g, 'a')}`)).status).toBe(401);
  expect((await me('nonsense')).status).toBe(401);
});

it('refuses what it cannot use, in words', async () => {
  for (const body of [{ name: 'x' }, { name: 7 }, [], null]) {
    const reply = await post(body);
    expect(reply.status).toBe(400);
    expect(((await reply.json()) as { error: { message: string } }).error.message).toMatch(/\.$/);
  }
  // That was the last one allowed this minute.
  expect((await post({ name: 'Sixth' })).status).toBe(429);
});
