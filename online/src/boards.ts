import type { Board, BoardRow, Place, Ranking, RankingRow } from '../../src/online/protocol.ts';
import { isPublicSong, judgeRun, MAX_RUN_BYTES, readRun, sameChart } from '../../src/online/run.ts';
import { DIFFICULTIES, MODS, type DifficultyId } from '../../src/types.ts';
import { CARD, cardOf, type CardRow } from './cards.ts';
import type { Env } from './env.ts';
import { json, readBytes, Refusal } from './http.ts';
import { signedIn } from './players.ts';
import { learnTitle } from './songs.ts';

const SHOWN = 50;
/** Charts of a song that a new one is compared with. */
const COMPARED = 4;
/** The rating is the sum of a player's best runs, each one counting a little less than the one before. */
const RATED = 30;
const FALLOFF = 0.9;

const toText = (bytes: Uint8Array): string => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
};
const fromText = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

const BETTER = '(b.score > s.score OR (b.score = s.score AND b.at < s.at))';
/** The list most players are on. Those with charts of the newest kind come first, so that a new kind starts a new list. */
const MAIN = 'SELECT id, players FROM charts WHERE song = ?1 AND difficulty = ?2 ORDER BY version >= ?3 DESC, players DESC, id LIMIT 1';
const MINE = `SELECT s.score, s.chart, c.players AS total, (SELECT COUNT(*) FROM scores b WHERE b.chart = s.chart AND ${BETTER}) + 1 AS place
  FROM scores s JOIN charts c ON c.id = s.chart WHERE s.player = ?1 AND s.song = ?2 AND s.difficulty = ?3`;

type Mine = { score: number; chart: number; total: number; place: number };
type Main = { id: number; players: number };
const placeOf = (mine: Mine, main: Main): Place => ({ place: mine.place, total: mine.total, score: mine.score, apart: mine.chart !== main.id });

/** POST /scores: a run, packed as in src/online/run.ts. Answers with the place of the player's best run. */
export async function submitRun(request: Request, env: Env, _match: string[], ctx: ExecutionContext): Promise<Response> {
  const player = await signedIn(request, env);
  const run = readRun(await readBytes(request, MAX_RUN_BYTES));
  if (run === 'outdated') throw new Refusal('refused', 'This version of the game is too old for the leaderboards. Update it to take part.');
  const judged = run && judgeRun(run);
  if (!run || !judged) throw new Refusal('refused', 'This run could not be checked, so it is not on the leaderboard.');

  const { song, notes, beatmapVersion: version } = run;
  const difficulty = DIFFICULTIES.indexOf(run.difficulty);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', notes.bytes));
  const hash = Array.from(digest.subarray(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');

  type Known = { id: number; version: number; stars: number };
  const [exact, before] = (await env.DB.batch([
    env.DB.prepare('SELECT id, version, stars FROM charts WHERE song = ? AND difficulty = ? AND hash = ?').bind(song, difficulty, hash),
    env.DB.prepare('SELECT s.score, s.chart, c.version FROM scores s JOIN charts c ON c.id = s.chart WHERE s.player = ? AND s.song = ? AND s.difficulty = ?').bind(player.id, song, difficulty),
  ])) as [D1Result<Known>, D1Result<{ score: number; chart: number; version: number }>];
  const chart = exact.results[0] ?? (await alike(env, run.notes, song, difficulty));
  const old = before.results[0];

  const { score, accuracy, maxCombo, counts } = judged.result;
  // Charts get better with new versions of the game, and then the old run is not about the same notes any more.
  const isBest = !old || score > old.score || (version > old.version && chart?.id !== old.chart);
  const work: D1PreparedStatement[] = [];
  if (isBest) {
    if (!chart) {
      work.push(
        env.DB.prepare('INSERT OR IGNORE INTO charts (song, difficulty, hash, version, stars, note_count, notes) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .bind(song, difficulty, hash, version, judged.stars, notes.count, toText(notes.bytes)),
      );
    } else if (version > chart.version) work.push(env.DB.prepare('UPDATE charts SET version = ? WHERE id = ?').bind(version, chart.id));
    // On an old chart everyone gets the stars of the first one, or a few notes would decide the order of equal runs.
    const points = chart ? Math.round((judged.points * chart.stars) / judged.stars) : judged.points;
    work.push(
      env.DB.prepare(
        `INSERT INTO scores (player, song, difficulty, chart, score, accuracy, combo, misses, mods, rate, points, at)
         VALUES (?1, ?2, ?3, COALESCE(?4, (SELECT id FROM charts WHERE song = ?2 AND difficulty = ?3 AND hash = ?5)), ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
         ON CONFLICT (player, song, difficulty) DO UPDATE SET chart = excluded.chart, score = excluded.score, accuracy = excluded.accuracy, combo = excluded.combo,
           misses = excluded.misses, mods = excluded.mods, rate = excluded.rate, points = excluded.points, at = excluded.at`,
      ).bind(player.id, song, difficulty, chart?.id ?? null, hash, score, accuracy, maxCombo, counts[4], run.mode.mods.reduce((bits, id) => bits | (1 << MODS.indexOf(id)), 0), Math.round(run.mode.rate * 100), points, Date.now()),
      env.DB.prepare(
        `UPDATE players SET level = MAX(level, ?2), rating = (
           SELECT CAST(ROUND(SUM(points * POW(${FALLOFF}, n))) AS INTEGER) FROM (
             SELECT points, ROW_NUMBER() OVER (ORDER BY points DESC) - 1 AS n FROM scores WHERE player = ?1 ORDER BY points DESC LIMIT ${RATED}
           )
         ) WHERE id = ?1`,
      ).bind(player.id, Math.min(run.level, 999)),
    );
    ctx.waitUntil(learnTitle(song, env));
  }
  const reads = [env.DB.prepare(MAIN).bind(song, difficulty, version), env.DB.prepare(MINE).bind(player.id, song, difficulty)];
  const done = await env.DB.batch([...work, ...reads]);
  const [main, mine] = done.slice(-2) as [D1Result<Main>, D1Result<Mine>];
  return json(placeOf(mine.results[0], main.results[0]));
}

/** A chart of this song that is nearly the same, or null. The one with the most players if there are several. */
async function alike(env: Env, notes: { count: number; bytes: Uint8Array<ArrayBuffer> }, song: string, difficulty: number): Promise<{ id: number; version: number; stars: number } | null> {
  const { results } = await env.DB.prepare('SELECT id, version, stars, note_count, notes FROM charts WHERE song = ?1 AND difficulty = ?2 AND note_count BETWEEN ?3 * 0.95 AND ?3 / 0.95 ORDER BY players DESC LIMIT ?4')
    .bind(song, difficulty, notes.count, COMPARED)
    .all<{ id: number; version: number; stars: number; note_count: number; notes: string }>();
  return results.find((c) => sameChart({ count: c.note_count, bytes: fromText(c.notes) }, notes)) ?? null;
}

/** GET /boards?song=&difficulty=&version=&me=. Without a secret, so that browsers need not ask for permission first. */
export async function readBoard(request: Request, env: Env): Promise<Response> {
  const q = new URL(request.url).searchParams;
  const song = q.get('song') ?? '';
  const difficulty = DIFFICULTIES.indexOf(q.get('difficulty') as DifficultyId);
  const version = Number(q.get('version'));
  if (!isPublicSong(song) || difficulty < 0 || !Number.isInteger(version)) throw new Refusal('bad_request', 'That leaderboard does not exist.');
  const [main, rows, mine] = (await env.DB.batch([
    env.DB.prepare(MAIN).bind(song, difficulty, version),
    env.DB.prepare(`SELECT ${CARD}, s.score, s.accuracy, s.misses, s.mods, s.rate FROM scores s JOIN players p ON p.id = s.player
      WHERE s.chart = (SELECT id FROM (${MAIN})) ORDER BY s.score DESC, s.at LIMIT ${SHOWN}`).bind(song, difficulty, version),
    env.DB.prepare(MINE).bind(q.get('me') ?? '', song, difficulty),
  ])) as [D1Result<Main>, D1Result<CardRow & { score: number; accuracy: number; misses: number; mods: number; rate: number }>, D1Result<Mine>];
  return json({
    rows: rows.results.map((r, i): BoardRow => ({ ...cardOf(r), place: i + 1, score: r.score, accuracy: r.accuracy, fullCombo: r.misses === 0, mods: r.mods, rate: r.rate / 100 })),
    total: main.results[0]?.players ?? 0,
    mine: mine.results[0] ? placeOf(mine.results[0], main.results[0]) : null,
  } satisfies Board);
}

/** Counting everyone reads everyone, so one count serves for a while. */
let counted = { total: 0, at: 0 };
const COUNT_MS = 5 * 60 * 1000;

/** GET /ranking?me= */
export async function readRanking(request: Request, env: Env): Promise<Response> {
  const me = new URL(request.url).searchParams.get('me') ?? '';
  const count = Date.now() - counted.at > COUNT_MS;
  const [rows, mine, total] = (await env.DB.batch([
    env.DB.prepare(`SELECT ${CARD}, p.rating FROM players p WHERE p.rating > 0 ORDER BY p.rating DESC LIMIT ${SHOWN}`),
    env.DB.prepare('SELECT p.rating, (SELECT COUNT(*) FROM players b WHERE b.rating > 0 AND b.rating > p.rating) + 1 AS place FROM players p WHERE p.id = ? AND p.rating > 0').bind(me),
    ...(count ? [env.DB.prepare('SELECT COUNT(*) AS total FROM players WHERE rating > 0')] : []),
  ])) as [D1Result<CardRow & { rating: number }>, D1Result<{ place: number; rating: number }>, D1Result<{ total: number }>?];
  if (total) counted = { total: total.results[0].total, at: Date.now() };
  return json({
    rows: rows.results.map((r, _, all): RankingRow => ({ ...cardOf(r), place: all.findIndex((o) => o.rating === r.rating) + 1, rating: r.rating })),
    total: Math.max(counted.total, rows.results.length, mine.results[0]?.place ?? 0),
    mine: mine.results[0] ?? null,
  } satisfies Ranking);
}
