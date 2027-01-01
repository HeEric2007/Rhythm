import { DurableObject } from 'cloudflare:workers';
import { CLOSED, LIVE_EVERY_MS, MAX_PLAYERS, PARTY_VERSION, PING, PING_EVERY_MS, PONG } from '../../src/online/party-protocol.ts';
import type { FromParty, PartyState, ToParty } from '../../src/online/party-protocol.ts';
import { cleanCode, CODE_LENGTH, CODE_LETTERS, finish, join, leave, lose, newParty, nextDue, pickSong, quit, readMessage, report, running, seatOf, setMode, settleTime, start } from '../../src/online/party-rules.ts';
import type { Env } from './env.ts';
import { json, Refusal } from './http.ts';
import { findPlayer, randomCode, signedIn } from './players.ts';

const MAX_MESSAGE = 1024;
/** Messages a player may send at once, and per second after that. Playing takes two a second. */
const BURST = 40;
const PER_SECOND = 8;
const REACT_EVERY_MS = 1000;
/** Connections that have not said who they are. More than this and the oldest have to go. */
const MAX_STRANGERS = 8;
/** Nobody who is still there is silent for this long. */
const SILENT_MS = PING_EVERY_MS * 3.5;
/** How often a party looks for players who vanished without a word, in a song and otherwise. */
const LOOK_PLAYING_MS = 30_000;
const LOOK_MS = 10 * 60_000;
/** A party that nobody has touched for this long is over, even with windows left open. */
const IDLE_MS = 2 * 3600_000;
/** Time to join after a party was made. */
const EMPTY_MS = 60_000;

/** Kept with each connection, also while the party sleeps. */
interface Badge {
  id: string | null;
  since: number;
  /** Loading progress is not worth a write to the database. */
  ratio?: number;
}

/** What may be forgotten when the party sleeps, because sleeping takes ten quiet seconds. */
interface Pace {
  left: number;
  at: number;
  reactedAt: number;
}

/** One party: everyone in it is connected to the same object. It sleeps between messages, and sleeping costs nothing. */
export class Party extends DurableObject<Env> {
  private party: PartyState | null;
  private readonly paces = new WeakMap<WebSocket, Pace>();
  /** Scores that have changed since everyone was told, by place in the round. Players send new ones all the time. */
  private readonly live = new Map<number, [score: number, combo: number]>();
  private liveTold = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.party = ctx.storage.kv.get<PartyState>('party') ?? null;
    for (const ws of ctx.getWebSockets()) {
      const { id, ratio } = badge(ws);
      const seat = this.party && id ? seatOf(this.party, id) : null;
      if (seat?.state === 'loading' && ratio) seat.ratio = ratio;
    }
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
  }

  /** False when there is a party with this code already. */
  async open(code: string): Promise<boolean> {
    if (this.party) return false;
    this.party = newParty(code);
    this.save();
    await this.wakeAt(Date.now() + EMPTY_MS);
    return true;
  }

  override async fetch(): Promise<Response> {
    const { 0: client, 1: ws } = new WebSocketPair();
    if (this.party) {
      this.ctx.acceptWebSocket(ws);
      wear(ws, { id: null, since: Date.now() });
      const strangers = this.ctx.getWebSockets().filter((s) => badge(s).id === null).sort((a, b) => badge(b).since - badge(a).since);
      for (const s of strangers.slice(MAX_STRANGERS)) s.close(CLOSED.notSignedIn, 'Nobody said hello.');
    } else {
      // A browser can't read why a connection was refused, but it can read why one was closed.
      ws.accept();
      ws.close(CLOSED.noParty, 'There is no party with this code.');
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, text: string | ArrayBuffer): Promise<void> {
    const now = Date.now();
    if (!this.mayTalk(ws, now)) return ws.close(CLOSED.flood, 'That was too much at once.');
    const message = typeof text === 'string' && text.length <= MAX_MESSAGE ? readMessage(text) : null;
    if (!message) return ws.close(CLOSED.unreadable, 'That message could not be read.');
    const { id } = badge(ws);
    if (message.t === 'hello') return id === null ? this.hello(ws, message) : undefined;
    // Somebody who was replaced, removed or not yet let in.
    if (!this.party || !id || !seatOf(this.party, id)) return;
    if (message.t === 'time') return send(ws, { t: 'time', at: message.at, now });
    if (message.t === 'react') return this.react(ws, id, message.no, now);
    if (message.t === 'live') return this.follow(this.party, id, message, now);
    if (message.t === 'leave') return this.part(ws, id, now);
    const wasLoading = seatOf(this.party, id)!.state === 'loading';
    if (this.apply(this.party, ws, id, message, now)) this.changed(!(wasLoading && message.t === 'seat' && message.state === 'loading'));
  }

  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    try {
      // The other side waits for an answer before it is closed for them too.
      ws.close(1000);
    } catch {
      // Closed already.
    }
    this.gone(ws, code === CLOSED.left);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    this.gone(ws, false);
  }

  override async alarm(): Promise<void> {
    const { party } = this;
    if (!party) return;
    const now = Date.now();
    if (now - this.touchedAt() >= IDLE_MS) return this.close(CLOSED.idle, 'This party was closed because nothing happened for a long time.');
    for (const ws of this.ctx.getWebSockets()) {
      const { id, since } = badge(ws);
      const heard = Math.max(since, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0);
      if (now - heard < SILENT_MS) continue;
      ws.close(1001, 'Nothing was heard for a while.');
      if (id) lose(party, id, now);
    }
    settleTime(party, now);
    this.changed();
  }

  private async hello(ws: WebSocket, { key, version, site, difficulty }: Extract<ToParty, { t: 'hello' }>): Promise<void> {
    if (version !== PARTY_VERSION) return ws.close(CLOSED.oldGame, version < PARTY_VERSION ? 'This version of Rhythm is too old to play together. Get the update first.' : 'The party server is older than your game. Try again later.');
    const player = await findPlayer(key, this.env);
    if (!player) return ws.close(CLOSED.notSignedIn, 'This device is not signed in any more.');
    // All of this could have changed while the database was asked.
    const { party } = this;
    if (!party) return ws.close(CLOSED.noParty, 'There is no party with this code.');
    if (this.ctx.storage.kv.get(`removed:${player.id}`)) return ws.close(CLOSED.removed, 'The host removed you from this party.');
    if (!join(party, { ...player, site, difficulty })) return ws.close(CLOSED.full, `This party is full. Up to ${MAX_PLAYERS} can play together.`);
    for (const old of this.socketsOf(player.id)) {
      wear(old, { id: null, since: 0 });
      old.close(CLOSED.elsewhere, 'You joined this party in another window.');
    }
    wear(ws, { id: player.id, since: Date.now() });
    this.touch();
    this.changed();
  }

  /** Returns whether anything is different now. */
  private apply(party: PartyState, ws: WebSocket, id: string, message: Exclude<ToParty, { t: 'hello' | 'time' | 'react' | 'live' | 'leave' }>, now: number): boolean {
    switch (message.t) {
      case 'seat':
        if (!report(party, id, message)) return false;
        wear(ws, { ...badge(ws), ratio: message.ratio });
        return true;
      case 'difficulty':
        seatOf(party, id)!.difficulty = message.difficulty;
        return true;
      case 'done':
        return finish(party, id, message.no, message.result, now);
      case 'quit':
        return quit(party, id, now, message.no);
    }
    if (party.host !== id) return false;
    this.touch();
    switch (message.t) {
      case 'song':
        return pickSong(party, message.song);
      case 'mode':
        return setMode(party, message.mode);
      case 'start':
        this.live.clear();
        return start(party, message.anyway, now, crypto.getRandomValues(new Uint32Array(1))[0]);
      case 'remove':
        if (message.id === id || !seatOf(party, message.id)) return false;
        this.ctx.storage.kv.put(`removed:${message.id}`, true);
        leave(party, message.id, now);
        for (const other of this.socketsOf(message.id)) {
          wear(other, { id: null, since: 0 });
          other.close(CLOSED.removed, 'The host removed you from this party.');
        }
        return true;
    }
  }

  private react(ws: WebSocket, id: string, no: number, now: number): void {
    const pace = this.paces.get(ws)!;
    if (now - pace.reactedAt < REACT_EVERY_MS) return;
    pace.reactedAt = now;
    this.tell({ t: 'react', id, no });
  }

  /** Collects scores and passes them on together, so that every player hears about all of them twice a second. */
  private follow({ round }: PartyState, id: string, { no, score, combo }: Extract<ToParty, { t: 'live' }>, now: number): void {
    const run = round?.runs.findIndex((r) => r.id === id) ?? -1;
    if (!round || round.no !== no || round.over || round.runs[run]?.state !== 'playing') return;
    this.live.set(run, [score, combo]);
    if (now - this.liveTold < LIVE_EVERY_MS * 0.8) return;
    this.liveTold = now;
    this.tell({ t: 'live', no, runs: [...this.live].map(([at, [s, c]]) => [at, s, c]) });
    this.live.clear();
  }

  private part(ws: WebSocket, id: string, now: number): void {
    wear(ws, { id: null, since: 0 });
    ws.close(CLOSED.left, 'You left the party.');
    leave(this.party!, id, now);
    this.changed();
  }

  private gone(ws: WebSocket, onPurpose: boolean): void {
    const { id } = badge(ws);
    if (!this.party || !id) return;
    wear(ws, { id: null, since: 0 });
    if (onPurpose) leave(this.party, id, Date.now());
    else lose(this.party, id, Date.now());
    this.changed();
  }

  /** Tells everyone, and writes it down unless it is only progress. */
  private changed(keep = true): void {
    const { party } = this;
    if (!party) return;
    if (!party.seats.length) return this.close(CLOSED.noParty, 'This party is over.');
    const now = Date.now();
    this.tell({ t: 'party', party, now });
    if (!keep) return;
    this.save();
    void this.wakeAt(Math.min(nextDue(party, now) ?? Infinity, now + (running(party) ? LOOK_PLAYING_MS : LOOK_MS)));
  }

  private save(): void {
    this.ctx.storage.kv.put('party', this.party);
  }

  /** An alarm that comes a little early does no harm, and one that stays needs no write. */
  private async wakeAt(at: number): Promise<void> {
    const set = await this.ctx.storage.getAlarm();
    if (set === null || set > at || set <= Date.now()) await this.ctx.storage.setAlarm(at);
  }

  private touchedAt(): number {
    return this.ctx.storage.kv.get<number>('touched') ?? 0;
  }

  private touch(): void {
    this.ctx.storage.kv.put('touched', Date.now());
  }

  private close(code: number, why: string): void {
    this.party = null;
    for (const ws of this.ctx.getWebSockets()) ws.close(code, why);
    void this.ctx.storage.deleteAlarm();
    void this.ctx.storage.deleteAll();
  }

  private socketsOf(id: string): WebSocket[] {
    return this.ctx.getWebSockets().filter((ws) => badge(ws).id === id);
  }

  private tell(message: FromParty): void {
    const text = JSON.stringify(message);
    for (const ws of this.ctx.getWebSockets()) if (badge(ws).id) sendText(ws, text);
  }

  private mayTalk(ws: WebSocket, now: number): boolean {
    let pace = this.paces.get(ws);
    if (!pace) this.paces.set(ws, (pace = { left: BURST, at: now, reactedAt: 0 }));
    pace.left = Math.min(BURST, pace.left + ((now - pace.at) / 1000) * PER_SECOND) - 1;
    pace.at = now;
    return pace.left >= 0;
  }
}

const badge = (ws: WebSocket): Badge => (ws.deserializeAttachment() as Badge | null) ?? { id: null, since: 0 };
const wear = (ws: WebSocket, b: Badge): void => ws.serializeAttachment(b);
const send = (ws: WebSocket, message: FromParty): void => sendText(ws, JSON.stringify(message));

function sendText(ws: WebSocket, text: string): void {
  try {
    ws.send(text);
  } catch {
    // Already closing; its close event does the rest.
  }
}

/** POST /parties: a new party, which waits a minute for its first player. */
export async function createParty(request: Request, env: Env): Promise<Response> {
  await signedIn(request, env);
  for (let tries = 0; tries < 5; tries++) {
    const code = randomCode(CODE_LENGTH, CODE_LETTERS);
    if (await env.PARTY.getByName(code).open(code)) return json({ code }, 201);
  }
  throw new Refusal('failed', 'No code was free. Try again.');
}

/** GET /parties/<code>, as a WebSocket. */
export async function joinParty(request: Request, env: Env, [, raw]: string[]): Promise<Response> {
  const code = cleanCode(raw);
  if (!code) throw new Refusal('not_found', 'There is no party with this code.');
  if (request.headers.get('Upgrade') !== 'websocket') throw new Refusal('bad_request', 'A party is joined with a WebSocket.');
  const { success } = await env.WRITES.limit({ key: `party ${request.headers.get('CF-Connecting-IP') ?? 'local'}` });
  if (!success) throw new Refusal('too_fast', 'That was a lot at once. Wait a minute and try again.');
  return env.PARTY.getByName(code).fetch(request);
}
