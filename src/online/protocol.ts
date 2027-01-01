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
