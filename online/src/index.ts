/** The online half of Rhythm: players, leaderboards and parties. */
import type { Env } from './env.ts';
import { json, OPEN_HEADERS, Refusal, refusal } from './http.ts';
import { createPlayer, signedIn } from './players.ts';

export { Party } from './party.ts';

type Handler = (request: Request, env: Env, match: string[]) => Promise<Response>;
const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** `limit` names the counter for writes; reading is only limited by the plan. */
const ROUTES: [method: string, path: RegExp, handler: Handler, limit?: 'SIGNUPS'][] = [
  ['GET', /^\/health$/, async () => json({ ok: true })],
  ['POST', /^\/players$/, createPlayer, 'SIGNUPS'],
  ['GET', /^\/me$/, async (request, env) => json(await signedIn(request, env))],
];

async function answer(request: Request, env: Env): Promise<Response> {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...OPEN_HEADERS, 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' } });
  }
  const { pathname } = new URL(request.url);
  for (const [method, path, handler, limit = 'WRITES'] of ROUTES) {
    const match = request.method === method && path.exec(pathname);
    if (!match) continue;
    if (WRITES.has(method)) {
      const { success } = await env[limit].limit({ key: request.headers.get('CF-Connecting-IP') ?? 'local' });
      if (!success) throw new Refusal('too_fast', 'That was a lot at once. Wait a minute and try again.');
    }
    return handler(request, env, match);
  }
  throw new Refusal('not_found', 'There is nothing here.');
}

export default { fetch: (request, env) => answer(request, env).catch(refusal) } satisfies ExportedHandler<Env>;
