import type { ErrorReply, OnlineErrorCode } from '../../src/online/protocol.ts';

const STATUS: Record<OnlineErrorCode, number> = { bad_request: 400, not_signed_in: 401, not_found: 404, too_fast: 429, too_large: 413, refused: 422, failed: 500 };

/** Thrown anywhere in a handler; the player sees the message. */
export class Refusal extends Error {
  readonly code: OnlineErrorCode;

  constructor(code: OnlineErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** No cookies are used, so any page may ask; what matters is the secret in the request. */
export const OPEN_HEADERS = { 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin', 'X-Content-Type-Options': 'nosniff' };

export const json = (value: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...OPEN_HEADERS, ...headers } });

export function refusal(error: unknown): Response {
  if (error instanceof Refusal) return json({ error: { code: error.code, message: error.message } } satisfies ErrorReply, STATUS[error.code]);
  console.error(error);
  return json({ error: { code: 'failed', message: 'Something went wrong on the server. Try again in a moment.' } } satisfies ErrorReply, 500);
}

/** The body as JSON, never more than `limit` bytes of it. */
export async function readJson(request: Request, limit = 16_384): Promise<Record<string, unknown>> {
  const bytes = await readBytes(request, limit);
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // Falls through to the same answer.
  }
  throw new Refusal('bad_request', 'That request could not be read.');
}

export async function readBytes(request: Request | Response, limit: number): Promise<Uint8Array<ArrayBuffer>> {
  const tooLarge = (): Refusal => new Refusal('too_large', 'That is too large to send.');
  if (Number(request.headers.get('Content-Length')) > limit) throw tooLarge();
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of request.body ?? []) {
    size += part.byteLength;
    if (size > limit) throw tooLarge();
    parts.push(part);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.byteLength;
  }
  return bytes;
}
