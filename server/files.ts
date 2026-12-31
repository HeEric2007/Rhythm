import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream';

export interface ByteRange {
  start: number;
  /** Inclusive. */
  end: number;
}

/** null = send everything (no range, or one we may ignore); 'invalid' = 416. */
export function parseRange(header: string | undefined, size: number): ByteRange | 'invalid' | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '');
  if (!match || (!match[1] && !match[2])) return null;
  if (!match[1]) {
    const length = Number(match[2]);
    return length > 0 && size > 0 ? { start: Math.max(0, size - length), end: size - 1 } : 'invalid';
  }
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (match[2] && Number(match[2]) < start) return null;
  return start < size ? { start, end } : 'invalid';
}

export function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  const plain = (tag: string) => tag.trim().replace(/^W\//, '');
  return header.trim() === '*' || header.split(',').some((tag) => plain(tag) === plain(etag));
}

/** Streams a file with ETag and Range support. Resolves to false, with nothing sent, if it's missing. */
export async function sendFile(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  headers: Record<string, string>,
): Promise<boolean> {
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) return false;

  const etag = `"${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}"`;
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.setHeader('ETag', etag);
  res.setHeader('Accept-Ranges', 'bytes');

  if (etagMatches(req.headers['if-none-match'], etag)) {
    res.writeHead(304).end();
    return true;
  }

  const ifRange = req.headers['if-range'];
  const range = !ifRange || ifRange === etag ? parseRange(req.headers.range, info.size) : null;
  if (range === 'invalid') {
    res.removeHeader('Cache-Control');
    res.writeHead(416, { 'Content-Range': `bytes */${info.size}` }).end();
    return true;
  }
  const { start, end } = range ?? { start: 0, end: info.size - 1 };
  res.setHeader('Content-Length', end - start + 1);
  if (range) res.setHeader('Content-Range', `bytes ${start}-${end}/${info.size}`);
  res.statusCode = range ? 206 : 200;
  if (req.method === 'HEAD' || info.size === 0) {
    res.end();
    return true;
  }
  // The callback swallows disconnects; pipeline has destroyed both streams by then.
  pipeline(createReadStream(path, { start, end }), res, () => {});
  return true;
}
