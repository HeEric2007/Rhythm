import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import type { IncomingHttpHeaders, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { clientKey, proxyHops } from '../../server/limits.ts';
import { createStatic, setSecurityHeaders } from '../../server/static.ts';

const script = 'console.log("hello");\n'.repeat(200);
let dir: string;
let server: Server;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rhythm-static-'));
  const dist = join(dir, 'dist');
  mkdirSync(join(dist, 'assets'), { recursive: true });
  writeFileSync(join(dist, 'index.html'), '<!doctype html>app');
  writeFileSync(join(dist, 'assets', 'main-abc123.js'), script);
  writeFileSync(join(dist, '.env'), 'secret');
  writeFileSync(join(dir, 'secret.txt'), 'secret');
  const serve = createStatic(dist);
  server = createServer((req, res) => {
    setSecurityHeaders(res);
    void serve(req, res);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
});
afterAll(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

function get(path: string, headers: Record<string, string> = {}) {
  return new Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    const { port } = server.address() as AddressInfo;
    const req = request({ host: '127.0.0.1', port, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

it('serves the app for page routes, uncached and isolated', async () => {
  for (const path of ['/', '/play/abc?x=1', '/index.html']) {
    const res = await get(path);
    expect(res.status).toBe(200);
    expect(res.body.toString()).toContain('app');
    expect(res.headers).toMatchObject({
      'cache-control': 'no-cache',
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-embedder-policy': 'require-corp',
      'x-content-type-options': 'nosniff',
    });
  }
});

it('compresses hashed scripts and caches them for good', async () => {
  const path = '/assets/main-abc123.js';
  const br = await get(path, { 'accept-encoding': 'gzip, deflate, br' });
  expect(br.headers).toMatchObject({
    'content-encoding': 'br',
    'content-type': 'text/javascript; charset=utf-8',
    'cache-control': expect.stringContaining('immutable'),
    vary: 'Accept-Encoding',
  });
  expect(brotliDecompressSync(br.body).toString()).toBe(script);
  expect((await get(path, { 'accept-encoding': 'br', 'if-none-match': br.headers.etag! })).status).toBe(304);
  const gzip = await get(path, { 'accept-encoding': 'gzip, br;q=0' });
  expect(gunzipSync(gzip.body).toString()).toBe(script);
  expect((await get(path)).body.toString()).toBe(script);
});

it.each(['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/..%5csecret.txt', '/.env', '/a%00.txt', '/%', '/missing.js'])(
  'does not serve %s',
  async (path) => {
    const res = await get(path);
    expect(res.status).toBe(404);
    expect(res.body.toString()).not.toContain('secret');
  },
);

it('identifies clients by the address that can be trusted', () => {
  const req = (remoteAddress: string, forwarded?: string) =>
    ({ socket: { remoteAddress }, headers: { 'x-forwarded-for': forwarded } }) as never;
  expect(clientKey(req('::ffff:1.2.3.4', '9.9.9.9'), 0)).toBe('1.2.3.4');
  expect(clientKey(req('10.0.0.1', 'forged, 5.5.5.5'), 1)).toBe('5.5.5.5');
  expect(clientKey(req('2001:db8:1:2:3:4:5:6'), 0)).toBe('2001:db8:1:2');
  expect(clientKey(req('2001:db8::1'), 0)).toBe('2001:db8:0:0');
  expect([proxyHops(undefined), proxyHops('true'), proxyHops('2'), proxyHops('no')]).toEqual([0, 1, 2, 0]);
});
