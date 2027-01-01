import type { Account } from '../../src/online/protocol.ts';
import { cleanName, hasSlur } from '../../src/online/names.ts';
import { cleanAccent, PICTURE_IDS } from '../../src/online/portraits.ts';
import type { Env } from './env.ts';
import { json, readJson, Refusal } from './http.ts';

/** No letters that look alike, because people read ids out loud. */
const LETTERS = '23456789abcdefghjkmnpqrstuvwxyz';
export const randomCode = (length: number, letters = LETTERS): string => {
  let code = '';
  // Values past the last full round would make the first letters more likely.
  const usable = 256 - (256 % letters.length);
  while (code.length < length) for (const byte of crypto.getRandomValues(new Uint8Array(length))) if (byte < usable && code.length < length) code += letters[byte % letters.length];
  return code;
};

async function hash(secret: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface Player {
  id: string;
  name: string;
}

export function checkName(raw: unknown): string {
  const name = cleanName(raw);
  if (!name) throw new Refusal('bad_request', 'Choose a name with 2 to 20 letters.');
  if (hasSlur(name)) throw new Refusal('refused', 'That name can hurt people. Choose another one.');
  return name;
}

export const cleanLevel = (raw: unknown): number => (Number.isInteger(raw) ? Math.min(999, Math.max(1, raw as number)) : 1);

/** POST /players {name, picture, accent, level}: a new player. The secret is shown this once and only its hash is kept. */
export async function createPlayer(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request);
  const name = checkName(body.name);
  const account: Account = { id: randomCode(10), secret: randomCode(32), name };
  await env.DB.prepare('INSERT INTO players (id, secret_hash, name, created_at, picture, accent, level) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(account.id, await hash(account.secret), name, Date.now(), PICTURE_IDS.find((id) => id === body.picture) ?? PICTURE_IDS[0], cleanAccent(body.accent), cleanLevel(body.level))
    .run();
  return json(account, 201);
}

/** The player a secret belongs to, or null. `credentials` looks like `<id>.<secret>`. */
export async function findPlayer(credentials: string, env: Env): Promise<Player | null> {
  const match = /^([2-9a-z]{10})\.([2-9a-z]{32})$/.exec(credentials);
  if (!match) return null;
  const row = await env.DB.prepare('SELECT id, name, secret_hash FROM players WHERE id = ?').bind(match[1]).first<Player & { secret_hash: string }>();
  if (!row || row.secret_hash !== (await hash(match[2]))) return null;
  return { id: row.id, name: row.name };
}

/** From the header `Authorization: Bearer <id>.<secret>`. */
export async function signedIn(request: Request, env: Env): Promise<Player> {
  const player = await findPlayer(/^Bearer (.+)$/.exec(request.headers.get('Authorization') ?? '')?.[1] ?? '', env);
  if (!player) throw new Refusal('not_signed_in', 'This device is not signed in any more.');
  return player;
}
