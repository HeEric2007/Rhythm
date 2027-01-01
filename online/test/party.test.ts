import { afterEach, beforeAll, expect, it } from 'vitest';
import { CLOSED, PARTY_VERSION, PING, PONG, START_MS, type FromParty, type PartyState, type ToParty } from '../../src/online/party-protocol.ts';
import type { Account } from '../../src/online/protocol.ts';
import { call, join } from './client.ts';
import { URL_BASE } from './server.ts';

const players: Account[] = [];
beforeAll(async () => {
  for (let i = 1; i < 10; i++) players.push(await join(`Player ${i}`));
});

const open = new Set<Client>();
afterEach(() => {
  for (const client of open) client.ws.close();
  open.clear();
});

const createParty = async (a: Account): Promise<string> => {
  const reply = await call<{ code: string }>('POST', '/parties', { as: a });
  expect(reply.status).toBe(201);
  return reply.body.code;
};

/** One player's connection, and everything it has heard. */
class Client {
  readonly ws: WebSocket;
  readonly heard: FromParty[] = [];
  party: PartyState | null = null;
  closed: { code: number; reason: string } | null = null;
  pongs = 0;
  private readonly waiting = new Set<() => void>();

  constructor(code: string, account: Account | null, more: Partial<Extract<ToParty, { t: 'hello' }>> = {}) {
    open.add(this);
    this.ws = new WebSocket(`${URL_BASE.replace('http', 'ws')}/parties/${code}`);
    this.ws.onopen = () => account && this.send({ t: 'hello', version: PARTY_VERSION, key: `${account.id}.${account.secret}`, site: false, difficulty: 'normal', ...more });
    this.ws.onmessage = ({ data }) => {
      if (data === PONG) this.pongs++;
      else {
        const message = JSON.parse(String(data)) as FromParty;
        this.heard.push(message);
        if (message.t === 'party') this.party = message.party;
      }
      this.look();
    };
    this.ws.onclose = ({ code: c, reason }) => {
      this.closed = { code: c, reason };
      this.look();
    };
  }

  private look(): void {
    for (const check of [...this.waiting]) check();
  }

  send(message: ToParty): void {
    this.ws.send(JSON.stringify(message));
  }

  /** Waits for a party that looks like this. */
  until(what: (party: PartyState) => boolean): Promise<PartyState> {
    return this.wait(() => (this.party && what(this.party) ? this.party : null));
  }

  wait<T>(find: () => T | null, ms = 8000): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(check);
        reject(new Error(`Waited in vain. ${JSON.stringify(this.closed)} ${JSON.stringify(this.party)}`));
      }, ms);
      const check = (): void => {
        const found = find();
        if (found === null) return;
        clearTimeout(timer);
        this.waiting.delete(check);
        resolve(found);
      };
      this.waiting.add(check);
      check();
    });
  }

  ended(): Promise<{ code: number; reason: string }> {
    return this.wait(() => this.closed);
  }
}

/** A party with the first `n` players in it. */
async function gather(n: number): Promise<{ code: string; all: Client[] }> {
  const code = await createParty(players[0]);
  const all: Client[] = [];
  for (let i = 0; i < n; i++) {
    all.push(new Client(code, players[i]));
    await Promise.all(all.map((c) => c.until((p) => p.seats.length === i + 1)));
  }
  return { code, all };
}

async function getReady(all: Client[]): Promise<void> {
  all[0].send({ t: 'song', song: { kind: 'demo' } });
  const { songNo } = await all[0].until((p) => p.song !== null);
  all.forEach((c, i) => c.send({ t: 'seat', songNo, state: i ? 'ready' : 'choosing' }));
  await all[0].until((p) => p.seats.every((s, i) => s.state === (i ? 'ready' : 'choosing')));
}

it('lets players join by the code, and tells everyone who is there', async () => {
  const { all: [a, b] } = await gather(2);
  const party = await a.until((p) => p.seats.length === 2);
  expect(party.host).toBe(players[0].id);
  expect(party.seats.map((s) => s.name)).toEqual([players[0].name, players[1].name]);
  // Nobody gets to see a secret.
  expect(JSON.stringify(a.heard) + JSON.stringify(b.heard)).not.toContain(players[0].secret);
});

it('says why somebody can not come in', async () => {
  expect(await new Client('HHHHH', players[0]).ended()).toMatchObject({ code: CLOSED.noParty, reason: 'There is no party with this code.' });
  const code = await createParty(players[0]);
  const wrong = { ...players[1], secret: players[1].secret.replace(/./g, 'a') };
  expect((await new Client(code, wrong).ended()).code).toBe(CLOSED.notSignedIn);
  expect((await new Client(code, players[1], { version: 0 }).ended()).code).toBe(CLOSED.oldGame);
  expect((await call('POST', '/parties')).status).toBe(401);
  // Whoever has not said hello hears nothing.
  const stranger = new Client(code, null);
  const a = new Client(code, players[0]);
  await a.until((p) => p.seats.length === 1);
  stranger.send({ t: 'song', song: { kind: 'demo' } });
  a.send({ t: 'time', at: 1 });
  await a.wait(() => a.heard.find((m) => m.t === 'time') ?? null);
  expect(a.party!.song).toBeNull();
  expect(stranger.heard).toEqual([]);
});

it('does not let a player back in who has deleted their profile', async () => {
  const { code, all: [a] } = await gather(1);
  const leaver = await join('Leaver');
  const b = new Client(code, leaver);
  await b.until((p) => p.seats.length === 2);
  expect((await call('DELETE', '/me', { as: leaver })).status).toBe(200);
  b.ws.close();
  await a.until((p) => p.seats[1].lostAt > 0);
  expect(await new Client(code, leaver).ended()).toEqual({ code: CLOSED.notSignedIn, reason: 'This device is not signed in any more.' });
});

it('is full with eight', async () => {
  const { code } = await gather(8);
  expect((await new Client(code, players[8]).ended()).code).toBe(CLOSED.full);
});

it('passes on neither nonsense nor what only the host may do', async () => {
  const { all: [a, b] } = await gather(2);
  b.send({ t: 'song', song: { kind: 'demo' } });
  b.send({ t: 'start', anyway: true });
  b.send({ t: 'remove', id: players[0].id });
  b.send({ t: 'difficulty', difficulty: 'expert' });
  const party = await a.until((p) => p.seats[1].difficulty === 'expert');
  expect(party).toMatchObject({ song: null, round: null });
  expect(party.seats).toHaveLength(2);
  b.ws.send('{"t":"chat","text":"hello"}');
  expect((await b.ended()).code).toBe(CLOSED.unreadable);
  const again = new Client(party.code, players[1]);
  await again.until((p) => p.seats.every((s) => !s.lostAt));
  again.ws.send(JSON.stringify({ t: 'react', no: 1, more: 'x'.repeat(2000) }));
  expect((await again.ended()).code).toBe(CLOSED.unreadable);
});

it('closes a connection that floods it, and nobody else notices', async () => {
  const { all: [a, b] } = await gather(2);
  for (let i = 0; i < 80; i++) b.send({ t: 'react', no: 1 });
  expect((await b.ended()).code).toBe(CLOSED.flood);
  await a.until((p) => p.seats[1].lostAt > 0);
  // One at a time is let through.
  expect(a.heard.filter((m) => m.t === 'react')).toHaveLength(1);
});

it('gives everyone the same start, and ends when all results are in', async () => {
  const { all } = await gather(4);
  await getReady(all);
  const before = Date.now();
  all[0].send({ t: 'start', anyway: false });
  const rounds = await Promise.all(all.map(async (c) => (await c.until((p) => p.round !== null)).round!));
  expect(new Set(rounds.map((r) => r.startAt)).size).toBe(1);
  expect(Math.abs(rounds[0].startAt - before - START_MS)).toBeLessThan(500);
  await new Promise((done) => setTimeout(done, START_MS + 100));
  const scores = [500_000, 800_000, 300_000, 0];
  all.forEach((c, i) => c.send({ t: 'done', no: 1, result: { score: scores[i], accuracy: 0.8, maxCombo: 10, out: i === 3 } }));
  const { round, wins } = await all[2].until((p) => p.round!.over);
  expect(round!.winners).toEqual([players[1].id]);
  expect(round!.runs.map((r) => [r.state, r.result!.score])).toEqual([['done', 500_000], ['done', 800_000], ['done', 300_000], ['out', 0]]);
  expect(wins).toEqual({ [players[1].id]: 1 });
});

it('passes scores on together, at most twice a second, and only while a song runs', async () => {
  const { all } = await gather(3);
  const [a, b, c] = all;
  await getReady(all);
  a.send({ t: 'live', no: 1, score: 1, combo: 1 });
  a.send({ t: 'start', anyway: false });
  await Promise.all(all.map((x) => x.until((p) => p.round !== null)));
  for (let i = 1; i <= 8; i++) {
    a.send({ t: 'live', no: 1, score: i * 1000, combo: i });
    b.send({ t: 'live', no: 1, score: i * 2000, combo: 0 });
    b.send({ t: 'live', no: 9, score: 999_999, combo: 0 });
    await new Promise((done) => setTimeout(done, 250));
  }
  const heard = c.heard.filter((m) => m.t === 'live');
  expect(heard.length).toBeGreaterThanOrEqual(3);
  expect(heard.length).toBeLessThanOrEqual(6);
  const last = new Map(heard.flatMap((m) => m.runs).map(([run, score]) => [run, score]));
  expect(last.get(0)).toBeGreaterThanOrEqual(6000);
  expect(last.get(1)).toBeGreaterThanOrEqual(12_000);
  expect(last.get(1)).toBeLessThanOrEqual(16_000);
  expect(last.has(2)).toBe(false);
});

it('keeps the seat of a lost player, also in a song, and hands over when the host leaves', async () => {
  const { code, all: [a, b, c] } = await gather(3);
  await getReady([a, b, c]);
  a.send({ t: 'start', anyway: false });
  await a.until((p) => p.round !== null);
  // Away without a word.
  b.ws.close();
  await a.until((p) => p.seats[1].lostAt > 0);
  const back = new Client(code, players[1]);
  const party = await back.until((p) => p.seats[1].lostAt === 0);
  expect(party.seats.map((s) => s.id)).toEqual(players.slice(0, 3).map((p) => p.id));
  expect(party.round!.runs[1]).toMatchObject({ id: players[1].id, state: 'playing' });
  a.send({ t: 'leave' });
  expect((await a.ended()).code).toBe(CLOSED.left);
  const after = await back.until((p) => p.seats.length === 2);
  expect(after.host).toBe(players[1].id);
  expect(after.round!.runs[0].state).toBe('left');
});

it('lets the host remove somebody for good, and one player in only once', async () => {
  const { code, all: [a, b] } = await gather(2);
  const second = new Client(code, players[1]);
  expect((await b.ended()).code).toBe(CLOSED.elsewhere);
  await second.until((p) => p.seats.length === 2);
  expect(a.party!.seats[1].lostAt).toBe(0);
  a.send({ t: 'remove', id: players[1].id });
  expect((await second.ended()).code).toBe(CLOSED.removed);
  expect((await new Client(code, players[1]).ended()).code).toBe(CLOSED.removed);
  await a.until((p) => p.seats.length === 1);
});

it('is gone when everyone has left', async () => {
  const { code, all: [a, b] } = await gather(2);
  a.send({ t: 'leave' });
  await b.until((p) => p.seats.length === 1);
  b.send({ t: 'leave' });
  await b.ended();
  expect((await new Client(code, players[0]).ended()).code).toBe(CLOSED.noParty);
});

it('remembers everything after it has slept', async () => {
  const { all: [a, b] } = await gather(2);
  a.send({ t: 'song', song: { kind: 'youtube', id: 'aqz-KE-bpKQ' } });
  const { songNo } = await b.until((p) => p.song !== null);
  b.send({ t: 'seat', songNo, state: 'loading', ratio: 0.4 });
  await a.until((p) => p.seats[1].ratio === 0.4);
  // Ten quiet seconds put it to sleep. A ping does not wake it.
  await new Promise((done) => setTimeout(done, 6000));
  a.ws.send(PING);
  await a.wait(() => a.pongs || null);
  await new Promise((done) => setTimeout(done, 7000));
  b.send({ t: 'difficulty', difficulty: 'hard' });
  const party = await a.until((p) => p.seats[1].difficulty === 'hard');
  expect(party).toMatchObject({ host: players[0].id, songNo, song: { kind: 'youtube', id: 'aqz-KE-bpKQ' } });
  expect(party.seats[1]).toMatchObject({ state: 'loading', ratio: 0.4 });
}, 30_000);
