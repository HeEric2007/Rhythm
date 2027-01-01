/** The rules of a party, without any connection: who is host, who plays, who won. The server applies them, the game shows them. */
import { sanitizeMode } from '../game/mode.ts';
import { isVideoId } from '../store/youtube.ts';
import { DIFFICULTIES, type DifficultyId, type PlayMode } from '../types.ts';
import { MAX_PLAYERS, PROBLEMS, REACTIONS, SEAT_STATES, START_MS } from './party-protocol.ts';
import type { PartyRun, PartySong, PartyState, Round, RunReport, Seat, ToParty } from './party-protocol.ts';

/** Without vowels there are no words in them, and without 0, 1, 2, 5, 8, B, I, L, O, S, U, V and Z nothing that looks alike. */
export const CODE_LETTERS = '34679CDFGHJKMNPQRTWXY';
export const CODE_LENGTH = 5;
const CODE = new RegExp(`^[${CODE_LETTERS}]{${CODE_LENGTH}}$`);

/** A code as typed or pasted, also as part of an invite link. Null when it can't be one. */
export function cleanCode(raw: string): string | null {
  const text = raw.slice(0, 300);
  const code = (/#party=([^&#]*)/i.exec(text)?.[1] ?? text).replace(/[\s._-]/g, '').toUpperCase();
  return CODE.test(code) ? code : null;
}

/** How long a place is kept for somebody whose connection was lost. */
export const SEAT_MS = 120_000;
/** A party can't wait that long for its host, or for a result. */
export const HOST_MS = 20_000;

export const newParty = (code: string): PartyState => ({ code, host: '', seats: [], song: null, songNo: 0, mode: sanitizeMode(null), round: null, wins: {} });

export const seatOf = (party: PartyState, id: string): Seat | undefined => party.seats.find((s) => s.id === id);
export const runOf = (round: Round | null, id: string): PartyRun | undefined => round?.runs.find((r) => r.id === id);
export const running = (party: PartyState): boolean => party.round !== null && !party.round.over;

/** False when the party is full. Somebody who comes back finds their place as it was. */
export function join(party: PartyState, who: { id: string; name: string; site: boolean; difficulty: DifficultyId }): boolean {
  const seat = seatOf(party, who.id);
  if (seat) Object.assign(seat, { name: who.name, site: who.site, lostAt: 0 });
  else {
    if (party.seats.length >= MAX_PLAYERS) return false;
    party.seats.push({ ...who, state: 'waiting', ratio: 0, problem: null, lostAt: 0 });
  }
  if (!party.host) party.host = who.id;
  return true;
}

export function lose(party: PartyState, id: string, now: number): void {
  const seat = seatOf(party, id);
  if (seat && !seat.lostAt) seat.lostAt = now;
}

/** Leaves for good, by choice or removed by the host. */
export function leave(party: PartyState, id: string, now: number): void {
  party.seats = party.seats.filter((s) => s.id !== id);
  quit(party, id, now);
  if (party.host === id) passHost(party);
}

/** To whoever has been here longest. */
function passHost(party: PartyState): void {
  party.host = (party.seats.find((s) => !s.lostAt && s.id !== party.host) ?? party.seats[0])?.id ?? '';
}

/** Everything that happens because time has passed. */
export function settleTime(party: PartyState, now: number): void {
  for (const seat of [...party.seats]) if (seat.lostAt && now - seat.lostAt >= SEAT_MS) leave(party, seat.id, now);
  const host = seatOf(party, party.host);
  if (host?.lostAt && now - host.lostAt >= HOST_MS) passHost(party);
  settleRound(party, now);
}

/** When settleTime() may have something to do next, or null. */
export function nextDue(party: PartyState, now: number): number | null {
  const waits = party.seats.filter((s) => s.lostAt).flatMap((s) => {
    const early = (s.id === party.host && party.seats.some((other) => !other.lostAt)) || (running(party) && runOf(party.round, s.id)?.result === null);
    return [s.lostAt + SEAT_MS, ...(early ? [s.lostAt + HOST_MS] : [])];
  }).filter((at) => at > now);
  return waits.length ? Math.min(...waits) : null;
}

export function pickSong(party: PartyState, song: PartySong): boolean {
  if (running(party)) return false;
  party.song = song;
  party.songNo++;
  for (const seat of party.seats) Object.assign(seat, { state: 'waiting', ratio: 0, problem: null });
  return true;
}

/** Nobody is held to a yes that was about something else. */
export function setMode(party: PartyState, mode: PlayMode): boolean {
  if (running(party)) return false;
  party.mode = { ...mode, seed: 0, tune: null };
  for (const seat of party.seats) if (seat.state === 'ready') seat.state = 'choosing';
  return true;
}

export function report(party: PartyState, id: string, news: Extract<ToParty, { t: 'seat' }>): boolean {
  const seat = seatOf(party, id);
  if (!seat || !party.song || news.songNo !== party.songNo) return false;
  seat.state = news.state;
  seat.ratio = news.state === 'loading' ? (news.ratio ?? 0) : 0;
  seat.problem = news.state === 'failed' ? (news.problem ?? 'failed') : null;
  return true;
}

/** Who would play if the host started now. The host's own yes is the start. */
export const playersNow = (party: PartyState): Seat[] =>
  party.seats.filter((s) => !s.lostAt && (s.state === 'ready' || (s.id === party.host && s.state === 'choosing')));
/** Who has neither said yes nor no. */
export const undecided = (party: PartyState): Seat[] =>
  party.seats.filter((s) => !s.lostAt && s.state !== 'sitting' && s.state !== 'failed' && !playersNow(party).includes(s));

export function start(party: PartyState, anyway: boolean, now: number, seed: number): boolean {
  const players = playersNow(party);
  if (running(party) || !party.song || !players.length || (!anyway && undecided(party).length)) return false;
  party.round = {
    no: (party.round?.no ?? 0) + 1,
    song: party.song,
    mode: party.mode.mods.includes('random') ? { ...party.mode, seed } : party.mode,
    startAt: now + START_MS,
    over: false,
    runs: players.map(({ id, name, difficulty }) => ({ id, name, difficulty, state: 'playing', result: null })),
    winners: [],
  };
  // The song stays, and so does everyone's copy of it.
  for (const seat of players) seat.state = 'choosing';
  return true;
}

/** Also takes the result of somebody who was given up on, as long as no other song has started. */
export function finish(party: PartyState, id: string, no: number, result: RunReport, now: number): boolean {
  const run = party.round?.no === no ? runOf(party.round, id) : undefined;
  if (!run || run.result || now < party.round!.startAt) return false;
  run.state = result.out ? 'out' : 'done';
  run.result = result;
  settleRound(party, now);
  return true;
}

/** Leaves the song, but not the party. */
export function quit(party: PartyState, id: string, now: number, no = party.round?.no): boolean {
  const run = party.round?.no === no ? runOf(party.round, id) : undefined;
  if (!run || run.result || run.state === 'left') return false;
  run.state = 'left';
  settleRound(party, now);
  return true;
}

/** A round is over when nobody is left to wait for. Then somebody has won, if anyone played against them. */
function settleRound(party: PartyState, now: number): void {
  const { round } = party;
  if (!round || round.over) return;
  const pending = round.runs.some((run) => {
    if (run.result || run.state === 'left') return false;
    const seat = seatOf(party, run.id);
    return seat !== undefined && (!seat.lostAt || now - seat.lostAt < HOST_MS);
  });
  if (pending) return;
  round.over = true;
  const [best] = ranked(round.runs);
  if (round.runs.length < 2 || !best?.result?.score) return;
  round.winners = round.runs.filter((r) => r.result?.score === best.result!.score).map((r) => r.id);
  for (const id of round.winners) party.wins[id] = (party.wins[id] ?? 0) + 1;
}

/** Best first: by score, then accuracy, then combo. Whoever has no result comes last. */
export function ranked(runs: readonly PartyRun[]): PartyRun[] {
  return [...runs].sort(
    (a, b) =>
      Number(b.result !== null) - Number(a.result !== null) ||
      Number(a.state === 'left') - Number(b.state === 'left') ||
      (a.result && b.result ? b.result.score - a.result.score || b.result.accuracy - a.result.accuracy || b.result.maxCombo - a.result.maxCombo : 0),
  );
}

// ---------------------------------------------------------------- reading what a player sent

type Raw = Record<string, unknown>;
const object = (v: unknown): Raw => (v && typeof v === 'object' ? (v as Raw) : {});
const count = (v: unknown, max: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, v)) : 0);
const whole = (v: unknown, max: number): number => Math.round(count(v, max));
const known = <T>(list: readonly T[], v: unknown): T | undefined => list.find((x) => x === v);

function cleanSong(raw: unknown): PartySong | null {
  const { kind, id } = object(raw);
  if (kind === 'demo') return { kind };
  return kind === 'youtube' && typeof id === 'string' && isVideoId(id) ? { kind, id } : null;
}

const cleanResult = (raw: unknown): RunReport => {
  const r = object(raw);
  return { score: whole(r.score, 1_000_000), accuracy: count(r.accuracy, 1), maxCombo: whole(r.maxCombo, 100_000), out: r.out === true };
};

/** A message with only the fields it should have, each of them in range, or null. Nothing else is ever passed on. */
export function readMessage(text: string): ToParty | null {
  let m: Raw;
  try {
    m = object(JSON.parse(text));
  } catch {
    return null;
  }
  const difficulty = known(DIFFICULTIES, m.difficulty);
  switch (m.t) {
    case 'hello':
      return typeof m.key === 'string' ? { t: 'hello', version: whole(m.version, 1000), key: m.key.slice(0, 100), site: m.site === true, difficulty: difficulty ?? 'normal' } : null;
    case 'time':
      return { t: 'time', at: count(m.at, 1e15) };
    case 'seat': {
      const state = known(SEAT_STATES, m.state);
      return state ? { t: 'seat', songNo: whole(m.songNo, 1e9), state, ratio: count(m.ratio, 1), problem: known(PROBLEMS, m.problem) } : null;
    }
    case 'difficulty':
      return difficulty ? { t: 'difficulty', difficulty } : null;
    case 'react':
      return typeof m.no === 'number' && m.no in REACTIONS ? { t: 'react', no: m.no } : null;
    case 'leave':
      return { t: 'leave' };
    case 'live':
      return { t: 'live', no: whole(m.no, 1e9), score: whole(m.score, 1_000_000), combo: whole(m.combo, 100_000) };
    case 'done':
      return { t: 'done', no: whole(m.no, 1e9), result: cleanResult(m.result) };
    case 'quit':
      return { t: 'quit', no: whole(m.no, 1e9) };
    case 'song': {
      const song = cleanSong(m.song);
      return song && { t: 'song', song };
    }
    case 'mode':
      return { t: 'mode', mode: sanitizeMode(m.mode) };
    case 'start':
      return { t: 'start', anyway: m.anyway === true };
    case 'remove':
      return typeof m.id === 'string' ? { t: 'remove', id: m.id.slice(0, 40) } : null;
    default:
      return null;
  }
}
