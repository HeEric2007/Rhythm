import { readFile, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';
import { ONLINE_URL } from '../src/app/links.ts';
import { etagMatches, sendFile } from './files.ts';

const brotli = promisify(brotliCompress);
const gz = promisify(gzip);

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};
const COMPRESSIBLE = /^text\/|javascript|json|xml|wasm|font\/ttf/;
const MIN_COMPRESS_BYTES = 1024;

/** Together these make the page cross-origin isolated, which gives finer timers. */
export const ISOLATION_HEADERS: Record<string, string> = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

/** The online server is the only other place the page may talk to and take pictures from. */
const online = process.env.VITE_ONLINE_URL || ONLINE_URL;
const ONLINE = online ? ` ${new URL(online).origin}` : '';
const ONLINE_LIVE = ONLINE.replace(/ http/, ' ws');

const SECURITY_HEADERS: Record<string, string> = {
  ...ISOLATION_HEADERS,
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' blob: data:${ONLINE}`,
    "media-src 'self' blob:",
    "font-src 'self' data:",
    `connect-src 'self' blob:${ONLINE}${ONLINE_LIVE}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
};

export function setSecurityHeaders(res: ServerResponse): void {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
}

/** Serves a Vite build: compressed text, long caching for hashed files, index.html for app routes. */
export function createStatic(distDir: string): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const root = resolve(distDir);
  /** Compressed once per file version, then kept; a build is a few hundred KB. */
  const compressed = new Map<string, Promise<Buffer>>();

  function locate(url: string): string | null {
    let path: string;
    try {
      path = decodeURIComponent(url.split('?', 1)[0]);
    } catch {
      return null;
    }
    if (path.includes('\0') || path.split(/[/\\]/).some((part) => part.startsWith('.'))) return null;
    const file = resolve(join(root, path));
    return file === root || file.startsWith(root + sep) ? file : null;
  }

  return async function serve(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    let file = locate(req.url ?? '/');
    let info = file ? await stat(file).catch(() => null) : null;
    if (file && !info?.isFile() && !extname(file)) {
      file = join(root, 'index.html');
      info = await stat(file).catch(() => null);
    }
    if (!file || !info?.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
      return;
    }

    const ext = extname(file);
    const type = MIME[ext] ?? 'application/octet-stream';
    const hashed = file.startsWith(join(root, 'assets') + sep);
    const headers: Record<string, string> = {
      'Content-Type': type,
      'Cache-Control': hashed
        ? 'public, max-age=31536000, immutable'
        : ext === '.html'
          ? 'no-cache'
          : 'public, max-age=3600',
    };
    if (!COMPRESSIBLE.test(type) || info.size < MIN_COMPRESS_BYTES) {
      if (!(await sendFile(req, res, file, headers))) res.writeHead(404).end();
      return;
    }

    headers.Vary = 'Accept-Encoding';
    const encoding = pickEncoding(req.headers['accept-encoding']);
    if (!encoding) {
      if (!(await sendFile(req, res, file, headers))) res.writeHead(404).end();
      return;
    }
    const version = `${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}`;
    const etag = `"${version}-${encoding}"`;
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
    res.setHeader('ETag', etag);
    if (etagMatches(req.headers['if-none-match'], etag)) {
      res.writeHead(304).end();
      return;
    }
    const key = `${file}|${version}|${encoding}`;
    let work = compressed.get(key);
    if (!work) {
      work = compress(file, encoding);
      compressed.set(key, work);
      work.catch(() => compressed.delete(key));
    }
    const body = await work;
    res.writeHead(200, { 'Content-Encoding': encoding, 'Content-Length': body.length });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
}

function pickEncoding(accept: string | string[] | undefined): 'br' | 'gzip' | null {
  const offered = String(accept ?? '')
    .split(',')
    .filter((part) => !/;\s*q=0(\.0*)?\s*$/.test(part))
    .map((part) => part.split(';')[0].trim());
  return offered.includes('br') ? 'br' : offered.includes('gzip') ? 'gzip' : null;
}

async function compress(file: string, encoding: 'br' | 'gzip'): Promise<Buffer> {
  const source = await readFile(file);
  return encoding === 'gzip'
    ? gz(source, { level: 9 })
    : brotli(source, {
        params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_SIZE_HINT]: source.length },
      });
}
