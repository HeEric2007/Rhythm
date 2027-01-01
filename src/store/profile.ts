import { pointsFor } from '../game/points.ts';
import { cleanAbout, cleanName } from '../online/names.ts';
import { ACCENTS, BANNER_IDS, cleanAccent, PICTURE_IDS, type BannerId, type PictureId } from '../online/portraits.ts';
import type { PlayResult } from '../types.ts';
import { TYPICAL } from './progress.ts';
import { bestResults } from './scores.ts';
import { songFacts, type SongFacts } from './song-facts.ts';
import { readJson, writeJson } from './storage.ts';

const KEY = 'rhythm.profile';
/** Best scores on top of a profile. */
export const SHOWN_BESTS = 6;

export interface Profile {
  /** Empty until the player has chosen one. */
  name: string;
  about: string;
  accent: string;
  /** `own` is the player's own picture, see own-pictures.ts. */
  picture: PictureId | 'own';
  banner: BannerId | 'own';
  /** Keys of the scores that are shown, in order; null = the best ones. */
  bests: string[] | null;
}

export const DEFAULT_NAME = 'Player';
const listeners = new Set<(profile: Profile) => void>();

const pick = <T>(all: readonly T[]): T => all[Math.floor(Math.random() * all.length)];
const oneOf = <T extends string>(all: readonly T[], v: unknown): T => all.find((id) => id === v) ?? all[0];

function sanitize(raw: object): Profile {
  const r = raw as Partial<Record<keyof Profile, unknown>>;
  const bests = Array.isArray(r.bests) ? r.bests.filter((key): key is string => typeof key === 'string' && key.length <= 80) : null;
  return {
    name: cleanName(r.name) ?? '',
    about: cleanAbout(r.about),
    accent: cleanAccent(r.accent),
    picture: r.picture === 'own' ? 'own' : oneOf(PICTURE_IDS, r.picture),
    banner: r.banner === 'own' ? 'own' : oneOf(BANNER_IDS, r.banner),
    bests: bests && [...new Set(bests)].slice(0, SHOWN_BESTS),
  };
}

/** Everyone starts with a face, a banner and a color of their own. */
export function getProfile(): Profile {
  const raw = readJson(KEY);
  if (raw && typeof raw === 'object') return sanitize(raw);
  const start: Profile = { name: '', about: '', accent: pick(ACCENTS), picture: pick(PICTURE_IDS), banner: pick(BANNER_IDS), bests: null };
  writeJson(KEY, start);
  return start;
}

export function updateProfile(change: Partial<Profile>): Profile {
  const next = sanitize({ ...getProfile(), ...change });
  writeJson(KEY, next);
  for (const fn of [...listeners]) fn(next);
  return next;
}

/** Returns the unsubscribe function. */
export function onProfile(fn: (profile: Profile) => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** A best score with everything that is needed to show it. */
export interface BestScore {
  /** `<song>|<difficulty>` */
  key: string;
  result: PlayResult;
  song: SongFacts;
  stars: number;
  points: number;
}

const DEMO = { title: 'First Light', artist: 'Rhythm' };

/** Every best score that can still be named, the ones worth most first. */
export function bestScores(): BestScore[] {
  const facts = songFacts();
  const all: BestScore[] = [];
  for (const result of bestResults()) {
    const { trackId, difficulty, accuracy } = result;
    const song = facts.get(trackId) ?? (trackId === 'demo' ? { ...DEMO, art: null, stars: { easy: 0, normal: 0, hard: 0, expert: 0 } } : null);
    if (!song) continue;
    const stars = song.stars[difficulty] || TYPICAL[difficulty].stars;
    all.push({ key: `${trackId}|${difficulty}`, result, song, stars, points: pointsFor({ stars, rate: result.mode?.rate, accuracy }) });
  }
  return all.sort((a, b) => b.points - a.points || b.result.score - a.result.score);
}

/** The scores on top of the profile: those that were chosen and still exist, or the best ones. */
export function shownScores(all: BestScore[], { bests }: Pick<Profile, 'bests'>): BestScore[] {
  const chosen = bests?.flatMap((key) => all.find((s) => s.key === key) ?? []);
  // A profile that came from another computer can name scores that this one has none of.
  return chosen && (chosen.length || !bests?.length) ? chosen : all.slice(0, SHOWN_BESTS);
}
