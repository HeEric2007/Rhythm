import { ONLINE_URL } from '../app/links.ts';
import type { Account, ErrorReply, OnlineErrorCode } from './protocol.ts';

/** Where the online server is, or null when this build has none: everything online is hidden then. */
export const ONLINE: string | null = (import.meta.env.VITE_ONLINE_URL as string | undefined) || ONLINE_URL;
const TIMEOUT_MS = 10_000;

export class OnlineError extends Error {
  readonly code: OnlineErrorCode | 'offline';

  constructor(code: OnlineErrorCode | 'offline', message: string) {
    super(message);
    this.code = code;
  }
}

/** Asks the online server. Throws an OnlineError with a message for the player. */
export async function ask<T>(method: string, path: string, opts: { account?: Account | null; body?: unknown; bytes?: Uint8Array<ArrayBuffer>; signal?: AbortSignal } = {}): Promise<T> {
  const { account, body, bytes, signal } = opts;
  const headers: Record<string, string> = {};
  if (account) headers.Authorization = `Bearer ${account.id}.${account.secret}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  let reply: Response;
  let value: unknown;
  try {
    reply = await fetch(ONLINE + path, { method, headers, body: bytes ?? (body === undefined ? undefined : JSON.stringify(body)), signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    value = await reply.json();
  } catch (error) {
    signal?.throwIfAborted();
    // Cloudflare's own pages (daily limit reached) are not JSON either.
    throw new OnlineError('offline', error instanceof SyntaxError ? 'Online play is taking a break. Try again later.' : 'The online server could not be reached. Check your connection.');
  }
  if (reply.ok) return value as T;
  const { code, message } = (value as Partial<ErrorReply>).error ?? {};
  throw new OnlineError(code ?? 'failed', message ?? 'That did not work. Try again.');
}
