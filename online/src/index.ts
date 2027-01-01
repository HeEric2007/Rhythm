/** The online half of Rhythm: players, leaderboards and parties. */
import { readBoard, readRanking, submitRun } from './boards.ts';
import type { Env } from './env.ts';
import { json, OPEN_HEADERS, Refusal, refusal } from './http.ts';
import { createParty, joinParty } from './party.ts';
import { createPlayer, signedIn } from './players.ts';
import { changeProfile, deletePlayer, putPicture, readCards, readPicture, readProfile, reportPlayer } from './profiles.ts';

export { Party } from './party.ts';

type Handler = (request: Request, env: Env, match: string[], ctx: ExecutionContext) => Promise<Response>;
const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** `limit` names the counter for writes; reading is only limited by the plan. */
const ROUTES: [method: string, path: RegExp, handler: Handler, limit?: 'SIGNUPS'][] = [
  ['GET', /^\/health$/, async () => json({ ok: true })],
  ['POST', /^\/players$/, createPlayer, 'SIGNUPS'],
  ['GET', /^\/me$/, async (request, env) => json(await signedIn(request, env))],
  ['PUT', /^\/me$/, changeProfile],
  ['PUT', /^\/me\/(picture|banner)$/, putPicture],
  ['DELETE', /^\/me$/, deletePlayer],
  ['GET', /^\/players$/, readCards],
  ['GET', /^\/players\/([2-9a-z]{10})$/, readProfile],
  ['POST', /^\/players\/([2-9a-z]{10})\/reports$/, reportPlayer],
  ['GET', /^\/pictures\/([2-9a-z]{10})\/(picture|banner)\/([0-9a-f]{16})$/, readPicture],
  ['POST', /^\/scores$/, submitRun],
  ['GET', /^\/boards$/, readBoard],
  ['GET', /^\/ranking$/, readRanking],
  ['POST', /^\/parties$/, createParty],
  ['GET', /^\/parties\/([^/]{1,40})$/, joinParty],
];

async function answer(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...OPEN_HEADERS, 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' } });
  }
  const { pathname } = new URL(request.url);
  for (const [method, path, handler, limit = 'WRITES'] of ROUTES) {
    const match = request.method === method && path.exec(pathname);
    if (!match) continue;
    const trusted = !!env.TEST_PASS && request.headers.get('X-Test-Pass') === env.TEST_PASS;
    if (WRITES.has(method) && !trusted) {
      const { success } = await env[limit].limit({ key: request.headers.get('CF-Connecting-IP') ?? 'local' });
      if (!success) throw new Refusal('too_fast', 'That was a lot at once. Wait a minute and try again.');
    }
    return handler(request, env, match, ctx);
  }
  throw new Refusal('not_found', 'There is nothing here.');
}

export default { fetch: (request, env, ctx) => answer(request, env, ctx).catch(refusal) } satisfies ExportedHandler<Env>;
