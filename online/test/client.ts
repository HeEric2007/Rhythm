import type { Account } from '../../src/online/protocol.ts';
import { TEST_PASS, URL_BASE } from './server.ts';

/** Asks the server like the game does, without the limits for one address. */
export async function call<T = unknown>(method: string, path: string, { as, body }: { as?: Account; body?: unknown } = {}): Promise<{ status: number; body: T; headers: Headers }> {
  const headers: Record<string, string> = { 'X-Test-Pass': TEST_PASS };
  if (as) headers.Authorization = `Bearer ${as.id}.${as.secret}`;
  const reply = await fetch(URL_BASE + path, { method, headers, body: body instanceof Uint8Array ? (body as Uint8Array<ArrayBuffer>) : body === undefined ? undefined : JSON.stringify(body) });
  return { status: reply.status, body: (await reply.json().catch(() => null)) as T, headers: reply.headers };
}

export const join = async (name: string, more: object = {}): Promise<Account> => (await call<Account>('POST', '/players', { body: { name, ...more } })).body;
