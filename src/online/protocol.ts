import type { DifficultyId } from '../types.ts';

/** What the game and its online server (online/) say to each other. Used by both, so nothing here may need a browser. */

export type OnlineErrorCode = 'bad_request' | 'not_signed_in' | 'not_found' | 'too_fast' | 'too_large' | 'refused' | 'failed';
export interface ErrorReply {
  error: { code: OnlineErrorCode; message: string };
}

/** What a device knows about its player. The secret never goes anywhere but the server. */
export interface Account {
  id: string;
  secret: string;
  name: string;
}

/* ---------- Players, leaderboards and the ranking ---------- */

/** What stands next to a player's name everywhere. */
export interface PlayerCard {
  id: string;
  name: string;
  /** Name of a drawn picture, or the path of the player's own on the online server. */
  picture: string;
  accent: string;
  level: number;
}

export interface BoardRow extends PlayerCard {
  place: number;
  score: number;
  accuracy: number;
  fullCombo: boolean;
  /** One bit for each of MODS. */
  mods: number;
  /** Speed of the song. */
  rate: number;
}

/** Where a player's best run stands. */
export interface Place {
  place: number;
  total: number;
  score: number;
  /** The player's chart differs from the one most players have, so this is about a list of its own. */
  apart: boolean;
}

/** GET /boards?song=&difficulty=&version=&me= */
export interface Board {
  rows: BoardRow[];
  total: number;
  mine: Place | null;
}

export interface RankingRow extends PlayerCard {
  place: number;
  rating: number;
}

/** GET /ranking?me= */
export interface Ranking {
  rows: RankingRow[];
  total: number;
  mine: { place: number; rating: number } | null;
}

/** A best run on a public profile. The server has checked it, and its title comes from YouTube. */
export interface PublicScore {
  song: string;
  title: string;
  artist: string;
  difficulty: DifficultyId;
  stars: number;
  score: number;
  accuracy: number;
  fullCombo: boolean;
  mods: number;
  rate: number;
}

/** GET /players/<id> */
export interface PublicProfile extends PlayerCard {
  about: string;
  /** Like `picture`. */
  banner: string;
  rating: number;
  /** Place in the ranking, null without a rating. */
  rank: number | null;
  bests: PublicScore[];
  /** The player has chosen these scores. */
  chosen: boolean;
  /** Pictures and text are hidden because of reports. */
  hidden: boolean;
}

/** PUT /me. `own` keeps or waits for an uploaded picture, see PUT /me/picture and /me/banner. */
export interface ProfileChange {
  name: string;
  about: string;
  accent: string;
  picture: string;
  banner: string;
  level: number;
  /** `<song>|<difficulty>`, or null for the best ones. */
  bests: string[] | null;
}

export const REPORT_REASONS = ['picture', 'words', 'score'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
