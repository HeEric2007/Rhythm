import { makeTake } from '../audio/speed.ts';
import { TrackError } from '../audio/source.ts';
import { askAsMe, onAccount } from '../online/account.ts';
import { PartyLink } from '../online/party.ts';
import type { PartyRun, PartySong, PartyState, Problem, RunReport, Seat, SeatState, ToParty } from '../online/party-protocol.ts';
import { PROBLEMS } from '../online/party-protocol.ts';
import { runOf, running, seatOf } from '../online/party-rules.ts';
import type { Account } from '../online/protocol.ts';
import type { DifficultyId, PlayResult } from '../types.ts';
import { ON_SITE } from './platform.ts';
import type { Together } from './run.ts';
import { LOAD_STEPS, loadSong, type LoadProgress, type Song } from './song.ts';

/** Others see how far this device is, but not more often than this. */
const PROGRESS_EVERY_MS = 1000;
/** The song starts with the clock as it is known then. */
const MEASURE_MS = 1500;
/** Share of the work that each step of loading is, as on the home screen. */
const STEP_SHARE = [0.1, 0.45, 0.35, 0.1];
/** The part of the bar for the copy at another speed. */
const COPY_SHARE = 0.15;

export interface PartyWatcher {
  /** Anything about the party, the song or the connection is different. */
  changed?(): void;
  react?(id: string, no: number): void;
  gone?(why: string): void;
}

const sameSong = (a: PartySong, b: PartySong): boolean => a.kind === b.kind && (a.kind === 'demo' || a.id === (b as { id: string }).id);

/** The party this device is in, from joining to leaving, whatever screen is open. */
export class PartySession {
  readonly me: string;
  party!: PartyState;
  /** The connection is there. */
  connected = true;
  /** Why the party is over, or null. */
  ended: string | null = null;
  /** The chosen song, once it is here. */
  song: Song | null = null;
  /** What went wrong with it, in full. Others only get a word for it. */
  trouble = '';
  /** Latest scores of the running song, by their place in the list of runs. */
  readonly live = new Map<number, { score: number; combo: number }>();
  private have: { song: PartySong; rate: number } | null = null;
  private link!: PartyLink;
  private readonly watchers = new Set<PartyWatcher>();
  private readonly begin: (song: Song, run: PartyRun, together: Together) => void;
  private loading: AbortController | null = null;
  /** The player has said yes while the song was still on its way. */
  private early = false;
  /** What that yes is about. */
  private asked = '';
  /** What the loading is for. */
  private wanted = '';
  /** Nothing may slow down the device while it plays. */
  private playing = false;
  private seenRound = 0;
  /** Said again when the connection comes back, because it may not have arrived. */
  private seatNews: Extract<ToParty, { t: 'seat' }> | null = null;
  private runNews: Extract<ToParty, { t: 'done' | 'quit' }> | null = null;
  private progressAt = 0;
  private forget = (): void => {};

  private constructor(account: Account, begin: PartySession['begin']) {
    this.me = account.id;
    this.begin = begin;
  }

  static create = (): Promise<string> => askAsMe<{ code: string }>('POST', '/parties').then((r) => r.code);

  /** Rejects with a message for the player. `begin` has to open the stage whenever a song starts with this player in it. */
  static join(code: string, account: Account, difficulty: DifficultyId, begin: PartySession['begin']): Promise<PartySession> {
    return new Promise((resolve, reject) => {
      const session = new PartySession(account, begin);
      session.link = new PartyLink(code, account, { site: ON_SITE, difficulty }, {
        connected: (party) => {
          session.connected = true;
          session.sayAgain(party);
          void session.link.measure();
        },
        party: (party) => {
          session.update(party);
          resolve(session);
        },
        react: (id, no) => session.watchers.forEach((w) => w.react?.(id, no)),
        live: (no, runs) => {
          if (no !== session.party.round?.no) return;
          for (const [run, score, combo] of runs) session.live.set(run, { score, combo });
        },
        broken: () => {
          session.connected = false;
          session.changed();
        },
        gone: (why, refused) => {
          session.end(why);
          reject(new Error(why));
          // When the player is really gone from the server, this device forgets them, and can go online anew.
          if (refused) void askAsMe('GET', '/me').catch(() => {});
        },
      });
      session.forget = onAccount((now) => {
        if (now?.id === session.me) return;
        const why = 'You are not online any more, so you left the party.';
        session.link.leave();
        session.end(why);
        reject(new Error(why));
      });
    });
  }

  watch(watcher: PartyWatcher): () => void {
    this.watchers.add(watcher);
    return () => void this.watchers.delete(watcher);
  }

  get seat(): Seat | undefined {
    return seatOf(this.party, this.me);
  }

  get hosting(): boolean {
    return this.party.host === this.me;
  }

  send(message: ToParty): void {
    this.link.send(message);
  }

  leave(): void {
    this.link.leave();
    this.end('You left the party.', true);
  }

  private end(why: string, byChoice = false): void {
    if (this.ended) return;
    this.connected = false;
    this.ended = why;
    this.loading?.abort();
    this.forget();
    if (!byChoice) this.watchers.forEach((w) => w.gone?.(why));
  }

  say(state: SeatState, more: { ratio?: number; problem?: Problem } = {}): void {
    this.seatNews = { t: 'seat', songNo: this.party.songNo, state, ...more };
    this.link.send(this.seatNews);
  }

  /** Counts as soon as the song is here, so nobody has to watch a bar before they can say it. */
  ready(): void {
    this.early = this.loading !== null;
    if (this.early) this.changed();
    else this.say('ready');
  }

  unready(): void {
    const waits = this.early;
    this.early = false;
    if (waits) this.changed();
    else this.say('choosing');
  }

  get readyEarly(): boolean {
    return this.early;
  }

  /** Loads the song again after it failed, or after sitting out. */
  retry(): void {
    this.wanted = '';
    this.load();
  }

  private changed(): void {
    for (const watcher of [...this.watchers]) watcher.changed?.();
  }

  private update(party: PartyState): void {
    this.party = party;
    // A new speed or the end of a song takes back a yes.
    if (this.seatNews?.state === 'ready' && this.seat?.state === 'choosing') this.seatNews.state = 'choosing';
    const asked = `${party.songNo} ${JSON.stringify(party.mode)}`;
    if (asked !== this.asked) this.early = false;
    this.asked = asked;
    const { round } = party;
    const run = runOf(round, this.me);
    if (round && round.no !== this.seenRound) {
      this.seenRound = round.no;
      if (!round.over && run?.state === 'playing') {
        if (this.song && !this.playing) return this.play(run);
        this.link.send({ t: 'quit', no: round.no });
      }
    }
    if (!this.playing) this.load();
    this.changed();
  }

  private sayAgain(party: PartyState): void {
    const seat = seatOf(party, this.me);
    if (this.seatNews?.songNo === party.songNo && seat && seat.state !== this.seatNews.state) this.link.send(this.seatNews);
    const run = this.runNews && party.round?.no === this.runNews.no ? runOf(party.round, this.me) : undefined;
    if (run && !run.result) this.link.send(this.runNews!);
  }

  // ---------------------------------------------------------------- the song

  private load(): void {
    const { song, songNo, mode } = this.party;
    if (!song || this.ended) return;
    const wanted = `${songNo} ${mode.rate}`;
    if (wanted === this.wanted) return;
    const other = !this.have || !sameSong(this.have.song, song);
    // Whoever sits out stays out when only the speed changes.
    if (!other && this.seat?.state === 'sitting') return;
    this.wanted = wanted;
    this.loading?.abort();
    this.trouble = '';
    if (!other && this.have!.rate === mode.rate) {
      this.loading = null;
      return this.say('choosing');
    }
    const mine = (this.loading = new AbortController());
    void this.fetchSong(song, mode.rate, mine, other).catch((error: unknown) => {
      if (this.loading !== mine || mine.signal.aborted) return;
      this.trouble = error instanceof Error ? error.message : 'Something went wrong. Try again.';
      this.say('failed', { problem: problemOf(error) });
      this.changed();
    });
  }

  private async fetchSong(from: PartySong, rate: number, mine: AbortController, other: boolean): Promise<void> {
    if (other) {
      this.song = null;
      this.have = null;
    }
    this.progressAt = -Infinity;
    const whole = rate === 1 ? 1 : 1 - COPY_SHARE;
    this.progress(0);
    if (ON_SITE && from.kind !== 'demo') throw new WebsiteError();
    const progress: LoadProgress = (step, ratio) => {
      const at = LOAD_STEPS.indexOf(step);
      if (this.loading === mine) this.progress(whole * (STEP_SHARE.slice(0, at).reduce((a, b) => a + b, 0) + STEP_SHARE[at] * (ratio ?? 0.3)));
    };
    const song = other ? await loadSong(from, progress, mine.signal) : this.song!;
    if (rate !== 1) {
      const making = makeTake(song.buffer, rate);
      const timer = setInterval(() => this.loading === mine && this.progress(whole + COPY_SHARE * making.done()), 250);
      await making.take;
      clearInterval(timer);
    }
    mine.signal.throwIfAborted();
    if (this.loading !== mine) return;
    this.loading = null;
    this.song = song;
    this.have = { song: from, rate };
    this.say(this.early && !this.hosting ? 'ready' : 'choosing');
    this.early = false;
    this.changed();
  }

  private progress(ratio: number): void {
    const now = performance.now();
    if (now - this.progressAt < PROGRESS_EVERY_MS) return;
    this.progressAt = now;
    this.say('loading', { ratio: Math.round(ratio * 100) / 100 });
  }

  // ---------------------------------------------------------------- playing

  private play(run: PartyRun): void {
    const { no, startAt } = this.party.round!;
    this.playing = true;
    this.live.clear();
    const measured = this.link.measure();
    const over = (): void => {
      this.playing = false;
      if (!this.ended) this.load();
    };
    const tell = (news: NonNullable<PartySession['runNews']>): void => {
      if (this.runNews?.no === no) return;
      this.runNews = news;
      this.link.send(news);
    };
    this.begin(this.song!, run, {
      session: this,
      no,
      startsAt: async () => {
        await Promise.race([measured, new Promise((done) => setTimeout(done, MEASURE_MS))]);
        return this.link.clock.toLocal(startAt);
      },
      report: (result, out) => tell({ t: 'done', no, result: reportOf(result, out) }),
      end: () => {
        // Without a result by now, the player has left the song.
        tell({ t: 'quit', no });
        over();
      },
    });
  }

  /** Whether everyone is through with the last song. */
  get resting(): boolean {
    return !running(this.party);
  }
}

class WebsiteError extends Error {
  constructor() {
    super('The website can only play the demo song. With the app you can play this one too.');
  }
}

export const reportOf = ({ score, accuracy, maxCombo }: PlayResult, out: boolean): RunReport => ({ score, accuracy, maxCombo, out });

function problemOf(error: unknown): Problem {
  if (error instanceof WebsiteError) return 'website';
  if (error instanceof TrackError) return PROBLEMS.find((p) => p === error.code) ?? 'failed';
  return error instanceof Error && /beat/.test(error.message) ? 'no_beat' : 'failed';
}
