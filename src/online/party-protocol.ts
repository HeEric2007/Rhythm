/** What the game and a party on the online server say to each other, as JSON over one WebSocket. */
import type { DifficultyId, PlayMode } from '../types.ts';

/** Raised when an older game could no longer follow. */
export const PARTY_VERSION = 1;
export const MAX_PLAYERS = 8;
/** From the host's click to the music: time to measure the clocks and to set up the stage. */
export const START_MS = 5000;
/** Sent as it is, and answered without waking the party. */
export const PING = 'ping';
export const PONG = 'pong';
export const PING_EVERY_MS = 20_000;
/** While playing everyone tells their score this often, as long as it changes. */
export const LIVE_EVERY_MS = 500;

/** Only songs that everyone can get by themselves. */
export type PartySong = { kind: 'demo' } | { kind: 'youtube'; id: string };

/** Why a song did not load, in the words of a fixed list: players never see text that others wrote. */
export const PROBLEMS = ['website', 'unavailable', 'too_long', 'live', 'blocked', 'no_beat', 'failed'] as const;
export type Problem = (typeof PROBLEMS)[number];

/** What can be said in a party. There is no chat. */
export const REACTIONS = ['Hi', "Let's go", 'Nice', 'Wow', 'So close', 'One more'] as const;

/**
 * `waiting`: there is no song yet, or a player has not started loading it. `choosing`: the song is there, and the
 * player picks a difficulty. `sitting`: not in for this song.
 */
export const SEAT_STATES = ['waiting', 'loading', 'choosing', 'ready', 'failed', 'sitting'] as const;
export type SeatState = (typeof SEAT_STATES)[number];

export interface Seat {
  id: string;
  name: string;
  /** Plays on the website, where only the demo song works. */
  site: boolean;
  state: SeatState;
  /** 0 to 1 while loading. */
  ratio: number;
  problem: Problem | null;
  difficulty: DifficultyId;
  /** When the connection was lost, in server time; 0 = connected. */
  lostAt: number;
}

export interface RunReport {
  score: number;
  /** 0 to 1. */
  accuracy: number;
  maxCombo: number;
  /** Ended early by Sudden death or an empty health bar. */
  out: boolean;
}

export interface PartyRun {
  id: string;
  name: string;
  difficulty: DifficultyId;
  /** `out` has a result and watches the rest. `left` has none. */
  state: 'playing' | 'out' | 'done' | 'left';
  result: RunReport | null;
}

/** One song played together. It stays until the next one starts, so that results can still come in. */
export interface Round {
  no: number;
  song: PartySong;
  mode: PlayMode;
  /** Server time at which the music starts. */
  startAt: number;
  over: boolean;
  runs: PartyRun[];
  /** Ids of whoever won, once it is over. */
  winners: string[];
}

export interface PartyState {
  code: string;
  host: string;
  /** In the order they came. */
  seats: Seat[];
  song: PartySong | null;
  /** Goes up with every song that is chosen, so that late news about the last one can be told apart. */
  songNo: number;
  mode: PlayMode;
  round: Round | null;
  /** By player id, also of players who left. */
  wins: Record<string, number>;
}

export type ToParty =
  | { t: 'hello'; version: number; key: string; site: boolean; difficulty: DifficultyId }
  /** For measuring the clock; `at` comes back. */
  | { t: 'time'; at: number }
  | { t: 'seat'; songNo: number; state: SeatState; ratio?: number; problem?: Problem }
  | { t: 'difficulty'; difficulty: DifficultyId }
  | { t: 'react'; no: number }
  | { t: 'leave' }
  // Only from a player in the round `no`.
  | { t: 'live'; no: number; score: number; combo: number }
  | { t: 'done'; no: number; result: RunReport }
  | { t: 'quit'; no: number }
  // Only from the host.
  | { t: 'song'; song: PartySong }
  | { t: 'mode'; mode: PlayMode }
  /** `anyway` leaves out whoever is not ready. */
  | { t: 'start'; anyway: boolean }
  | { t: 'remove'; id: string };

export type FromParty =
  | { t: 'party'; party: PartyState; now: number }
  | { t: 'time'; at: number; now: number }
  | { t: 'react'; id: string; no: number }
  /** How it stands in the round `no`. `run` is a place in its list of runs; who is missing has nothing new. */
  | { t: 'live'; no: number; runs: [run: number, score: number, combo: number][] };

/** Why the server ended the connection. After these a player does not come back by themselves. */
export const CLOSED = {
  left: 4000,
  unreadable: 4400,
  notSignedIn: 4401,
  removed: 4403,
  noParty: 4404,
  elsewhere: 4409,
  full: 4410,
  idle: 4411,
  oldGame: 4426,
  flood: 4429,
} as const;
