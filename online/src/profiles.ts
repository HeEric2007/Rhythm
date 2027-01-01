import { cleanAbout, hasSlur } from '../../src/online/names.ts';
import { BANNER_IDS, cleanAccent, PICTURE_IDS, SLOTS, webpSize, type Slot } from '../../src/online/portraits.ts';
import { REPORT_REASONS, type PlayerCard, type PublicProfile, type PublicScore } from '../../src/online/protocol.ts';
import { isPublicSong } from '../../src/online/run.ts';
import { DIFFICULTIES, type DifficultyId } from '../../src/types.ts';
import { CARD, cardOf, shownPicture, type CardRow } from './cards.ts';
import type { Env } from './env.ts';
import { json, OPEN_HEADERS, readBytes, readJson, Refusal } from './http.ts';
import { checkName, cleanLevel, signedIn } from './players.ts';

const BESTS = 6;
const MAX_CARDS = 20;
/** Reports by this many players hide a profile until the owner has looked. */
const ENOUGH_REPORTS = 3;

interface ScoreRow {
  song: string;
  title: string | null;
  artist: string | null;
  difficulty: number;
  stars: number;
  score: number;
  accuracy: number;
  misses: number;
  mods: number;
  rate: number;
}
const SCORE = 's.song, t.title, t.artist, s.difficulty, c.stars, s.score, s.accuracy, s.misses, s.mods, s.rate';
const WITH_SONG = 'JOIN charts c ON c.id = s.chart LEFT JOIN songs t ON t.id = s.song';

const scoreOf = (r: ScoreRow): PublicScore => ({
  song: r.song, title: r.title ?? 'YouTube song', artist: r.artist ?? '', difficulty: DIFFICULTIES[r.difficulty], stars: r.stars,
  score: r.score, accuracy: r.accuracy, fullCombo: r.misses === 0, mods: r.mods, rate: r.rate / 100,
});

/** GET /players/<id> */
export async function readProfile(_request: Request, env: Env, [, id]: string[]): Promise<Response> {
  type Row = CardRow & { about: string; banner: string; bests: string | null; rating: number; rank: number };
  const [who, top, chosen] = (await env.DB.batch([
    env.DB.prepare(`SELECT ${CARD}, p.about, p.banner, p.bests, p.rating, CASE WHEN p.rating > 0 THEN (SELECT COUNT(*) FROM players b WHERE b.rating > 0 AND b.rating > p.rating) + 1 END AS rank FROM players p WHERE p.id = ?`).bind(id),
    env.DB.prepare(`SELECT ${SCORE} FROM scores s ${WITH_SONG} WHERE s.player = ? ORDER BY s.points DESC LIMIT ${BESTS}`).bind(id),
    env.DB.prepare(
      `SELECT ${SCORE} FROM json_each((SELECT bests FROM players WHERE id = ?1)) j
       JOIN scores s ON s.player = ?1 AND s.song = json_extract(j.value, '$[0]') AND s.difficulty = json_extract(j.value, '$[1]') ${WITH_SONG} ORDER BY j.key`,
    ).bind(id),
  ])) as [D1Result<Row>, D1Result<ScoreRow>, D1Result<ScoreRow>];
  const p = who.results[0];
  if (!p) throw new Refusal('not_found', 'This player is no longer here.');
  return json({
    ...cardOf(p),
    about: p.hidden ? '' : p.about,
    banner: shownPicture(p.banner, p.hidden, BANNER_IDS[0]),
    rating: p.rating,
    rank: p.rank,
    bests: (p.bests === null ? top : chosen).results.map(scoreOf),
    chosen: p.bests !== null,
    hidden: p.hidden === 1,
  } satisfies PublicProfile);
}

/** GET /players?ids=a,b,c: what stands next to the names of these players, in any order. */
export async function readCards(request: Request, env: Env): Promise<Response> {
  const ids = (new URL(request.url).searchParams.get('ids') ?? '').split(',').filter((id) => /^[2-9a-z]{10}$/.test(id)).slice(0, MAX_CARDS);
  if (!ids.length) return json([] satisfies PlayerCard[]);
  const { results } = await env.DB.prepare(`SELECT ${CARD} FROM players p WHERE p.id IN (${ids.map(() => '?').join(', ')})`).bind(...ids).all<CardRow>();
  return json(results.map(cardOf) satisfies PlayerCard[]);
}

/** The chosen scores as they are stored. Only the player's own ones are ever shown, so it is enough that they can exist. */
function cleanBests(raw: unknown): string | null {
  if (!Array.isArray(raw)) return null;
  const pairs = raw.slice(0, BESTS).flatMap((key) => {
    const [song, difficulty] = typeof key === 'string' ? key.split('|') : [];
    const level = DIFFICULTIES.indexOf(difficulty as DifficultyId);
    return song && isPublicSong(song) && level >= 0 ? [[song, level]] : [];
  });
  return JSON.stringify(pairs);
}

const pathOf = (id: string, slot: Slot, hash: string): string => `/pictures/${id}/${slot}/${hash}`;
/** Whoever was reported and found to be fine can be reported again once there is something new to see. */
const reopen = (env: Env, id: string): D1PreparedStatement => env.DB.prepare('DELETE FROM reports WHERE player = ? AND settled = 1').bind(id);

/** PUT /me: everything about a profile but the bytes of its pictures. */
export async function changeProfile(request: Request, env: Env): Promise<Response> {
  const { id } = await signedIn(request, env);
  const body = await readJson(request);
  const name = checkName(body.name);
  const about = cleanAbout(body.about);
  if (hasSlur(about)) throw new Refusal('refused', 'The text about you can hurt people. Choose other words.');
  const work = [
    env.DB.prepare('UPDATE players SET name = ?2, about = ?3, accent = ?4, level = MAX(level, ?5), bests = ?6 WHERE id = ?1').bind(id, name, about, cleanAccent(body.accent), cleanLevel(body.level), cleanBests(body.bests)),
    reopen(env, id),
  ];
  for (const [slot, drawn] of [['picture', PICTURE_IDS], ['banner', BANNER_IDS]] as const) {
    if (body[slot] === 'own') continue;
    // What is not shown is not kept.
    work.push(
      env.DB.prepare(`UPDATE players SET ${slot} = ? WHERE id = ?`).bind(drawn.find((d) => d === body[slot]) ?? drawn[0], id),
      env.DB.prepare('DELETE FROM pictures WHERE player = ? AND slot = ?').bind(id, slot),
    );
  }
  const done = await env.DB.batch([...work, env.DB.prepare('SELECT picture, banner FROM players WHERE id = ?').bind(id)]);
  return json({ name, ...(done.at(-1)!.results[0] as object) });
}

/** PUT /me/picture and /me/banner: a WebP file with nothing but the picture in it. */
export async function putPicture(request: Request, env: Env, [, name]: string[]): Promise<Response> {
  const slot = name as Slot;
  const { id } = await signedIn(request, env);
  const { width, height, maxBytes } = SLOTS[slot];
  const bytes = await readBytes(request, maxBytes);
  const size = webpSize(bytes);
  if (!size || size.width < 16 || size.height < 16 || size.width > width || size.height > height) throw new Refusal('refused', 'That picture can not be used. Choose another one.');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hash = Array.from(digest.subarray(0, 8), (b) => b.toString(16).padStart(2, '0')).join('');
  const path = pathOf(id, slot, hash);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO pictures (player, slot, hash, bytes) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (player, slot) DO UPDATE SET hash = ?3, bytes = ?4').bind(id, slot, hash, bytes.toBase64()),
    env.DB.prepare(`UPDATE players SET ${slot} = ? WHERE id = ?`).bind(path, id),
    reopen(env, id),
  ]);
  return json({ path });
}

/** GET /pictures/<id>/<slot>/<hash>: another picture has another address, so browsers can keep this one. */
export async function readPicture(_request: Request, env: Env, [, id, slot, hash]: string[]): Promise<Response> {
  const row = await env.DB.prepare('SELECT i.bytes FROM pictures i JOIN players p ON p.id = i.player WHERE i.player = ? AND i.slot = ? AND i.hash = ? AND p.hidden = 0').bind(id, slot, hash).first<{ bytes: string }>();
  if (!row) throw new Refusal('not_found', 'This picture is no longer here.');
  return new Response(Uint8Array.fromBase64(row.bytes), {
    headers: { ...OPEN_HEADERS, 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=31536000, immutable', 'Content-Security-Policy': "default-src 'none'" },
  });
}

/** DELETE /me: nothing of the player is left afterwards. */
export async function deletePlayer(request: Request, env: Env): Promise<Response> {
  const { id } = await signedIn(request, env);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM scores WHERE player = ?').bind(id),
    env.DB.prepare('DELETE FROM pictures WHERE player = ?').bind(id),
    env.DB.prepare('DELETE FROM reports WHERE player = ?1 OR reporter = ?1').bind(id),
    env.DB.prepare('DELETE FROM players WHERE id = ?').bind(id),
  ]);
  return json({ ok: true });
}

/** POST /players/<id>/reports {reason} */
export async function reportPlayer(request: Request, env: Env, [, id]: string[]): Promise<Response> {
  const me = await signedIn(request, env);
  const { reason: raw } = await readJson(request);
  const reason = REPORT_REASONS.find((r) => r === raw);
  if (!reason || me.id === id) throw new Refusal('bad_request', 'Choose what is wrong.');
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO reports (player, reporter, reason, at) SELECT id, ?2, ?3, ?4 FROM players WHERE id = ?1
       ON CONFLICT (player, reporter) DO UPDATE SET reason = excluded.reason, at = excluded.at`,
    ).bind(id, me.id, reason, Date.now()),
    // A suspicious score is no reason to hide somebody's picture.
    env.DB.prepare(
      `UPDATE players SET hidden = 1 WHERE id = ?1 AND hidden = 0
       AND (SELECT COUNT(*) FROM reports WHERE player = ?1 AND settled = 0 AND reason <> 'score') >= ${ENOUGH_REPORTS}`,
    ).bind(id),
  ]);
  return json({ ok: true });
}
