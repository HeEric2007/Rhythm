import { ONLINE } from './api.ts';
import type { Account } from './protocol.ts';
import { CLOSED, PARTY_VERSION, PING, PING_EVERY_MS, PONG } from './party-protocol.ts';
import type { FromParty, PartyState, ToParty } from './party-protocol.ts';
import { ServerClock } from './server-clock.ts';
import type { DifficultyId } from '../types.ts';

/** After this long without an answer a connection is as good as gone. */
const ANSWER_MS = 8000;
const RETRY_MS = [300, 1000, 2000, 4000, 5000];
/** As long as the server keeps the place. */
const GIVE_UP_MS = 120_000;
const SAMPLES = 6;

export const LOST = 'The connection to the party was lost.';

export interface PartyEvents {
  party(party: PartyState): void;
  /** After every connection, also the first. What was sent while it was gone did not arrive. */
  connected(party: PartyState): void;
  react(id: string, no: number): void;
  /** Scores of the round `no`, by their place in its list of runs. */
  live(no: number, runs: [run: number, score: number, combo: number][]): void;
  /** The connection broke, and is being made again. */
  broken(): void;
  /** It is over, and this is why. `refused` when the server does not know the player. */
  gone(why: string, refused: boolean): void;
}

/** The connection to a party. It comes back by itself when it breaks. */
export class PartyLink {
  readonly clock = new ServerClock();
  private readonly url: string;
  private readonly hello: ToParty;
  private readonly events: PartyEvents;
  private ws: WebSocket | null = null;
  private open = false;
  /** Whether there has ever been an answer. */
  private known = false;
  private over = false;
  private tries = 0;
  private brokenAt = 0;
  private heardAt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private answerTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly pingTimer: ReturnType<typeof setInterval>;
  /** Resolves the running measurement with each answer. */
  private answered: (() => void) | null = null;
  private measuring: Promise<void> | null = null;

  constructor(code: string, account: Account, about: { site: boolean; difficulty: DifficultyId }, events: PartyEvents) {
    this.url = `${ONLINE!.replace(/^http/, 'ws')}/parties/${code}`;
    this.hello = { t: 'hello', version: PARTY_VERSION, key: `${account.id}.${account.secret}`, ...about };
    this.events = events;
    this.pingTimer = setInterval(() => this.ping(), PING_EVERY_MS);
    window.addEventListener('online', this.retryNow);
    window.addEventListener('pagehide', this.leave);
    this.connect();
  }

  /** What can't be sent now is lost; see `connected`. */
  send(message: ToParty): void {
    if (this.open) this.ws!.send(JSON.stringify(message));
  }

  /** Leaves for good. */
  readonly leave = (): void => {
    this.send({ t: 'leave' });
    this.end();
  };

  /** Finds out what time it is on the server, with a few questions one after the other. */
  measure(): Promise<void> {
    return (this.measuring ??= this.ask().finally(() => (this.measuring = null)));
  }

  private async ask(): Promise<void> {
    this.clock.renew();
    for (let i = 0; i < SAMPLES && this.open; i++) {
      const answer = new Promise<void>((resolve) => (this.answered = resolve));
      this.send({ t: 'time', at: performance.now() });
      await Promise.race([answer, new Promise((resolve) => setTimeout(resolve, 1000))]);
    }
  }

  private connect(): void {
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify(this.hello));
    ws.onmessage = (e) => this.receive(String(e.data), performance.now());
    ws.onclose = (e) => this.lost(e.code, e.reason);
    clearTimeout(this.answerTimer);
    this.answerTimer = setTimeout(() => this.drop(), ANSWER_MS);
  }

  private receive(text: string, at: number): void {
    this.heardAt = at;
    if (text === PONG) return;
    const message = JSON.parse(text) as FromParty;
    if (message.t === 'time') {
      this.clock.add(message.at, message.now, at);
      this.answered?.();
    } else if (message.t === 'live') this.events.live(message.no, message.runs);
    else if (message.t === 'react') this.events.react(message.id, message.no);
    else if (message.t === 'party') {
      const fresh = !this.open;
      if (fresh) {
        clearTimeout(this.answerTimer);
        this.open = this.known = true;
        this.tries = 0;
      }
      if (fresh) this.events.connected(message.party);
      this.events.party(message.party);
    }
  }

  private ping(): void {
    if (!this.open) return;
    const sent = performance.now();
    this.ws!.send(PING);
    clearTimeout(this.answerTimer);
    this.answerTimer = setTimeout(() => this.heardAt < sent && this.drop(), ANSWER_MS);
  }

  /** A dead connection can take minutes to close by itself. */
  private drop(): void {
    const { ws } = this;
    if (!ws) return;
    ws.onopen = ws.onmessage = ws.onclose = null;
    ws.close();
    this.lost(1006, '');
  }

  private lost(code: number, reason: string): void {
    if (this.over) return;
    const now = performance.now();
    if (this.open) this.brokenAt = now;
    this.open = false;
    this.ws = null;
    clearTimeout(this.answerTimer);
    // From 4000 on the server has said why, and would say so again.
    if (code >= 4000) return this.fail(reason || LOST, code === CLOSED.notSignedIn);
    if (!this.known) return this.fail('The online server could not be reached. Check your connection.');
    if (now - this.brokenAt > GIVE_UP_MS) return this.fail(LOST);
    if (!this.tries) this.events.broken();
    this.retryTimer = setTimeout(() => this.connect(), RETRY_MS[Math.min(this.tries++, RETRY_MS.length - 1)]);
  }

  private readonly retryNow = (): void => {
    if (this.over || this.ws || !this.known) return;
    clearTimeout(this.retryTimer);
    this.connect();
  };

  private fail(why: string, refused = false): void {
    this.end();
    this.events.gone(why, refused);
  }

  private end(): void {
    this.over = true;
    this.open = false;
    clearInterval(this.pingTimer);
    clearTimeout(this.retryTimer);
    clearTimeout(this.answerTimer);
    window.removeEventListener('online', this.retryNow);
    window.removeEventListener('pagehide', this.leave);
    this.ws?.close(1000);
    this.ws = null;
  }
}
