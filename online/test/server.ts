import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ONLINE_URL } from '../../src/app/links.ts';

export const PORT = Number(process.env.ONLINE_PORT ?? 8790);
/** On the real server instead, only for e2e/party.ts. */
export const LIVE = process.argv.includes('--live');
export const URL_BASE = LIVE ? ONLINE_URL! : `http://127.0.0.1:${PORT}`;
/** Stands in for YouTube, on the next port. */
const YOUTUBE_PORT = PORT + 1;
/** Goes past the limits for one address, which the tests would reach at once. */
export const TEST_PASS = 'only-in-tests';
const wrangler = join(import.meta.dirname, '../../node_modules/wrangler/bin/wrangler.js');
const config = join(import.meta.dirname, '../wrangler.jsonc');

/** Starts the online server with an empty database, and returns how to stop it. */
export async function startServer(vars: Record<string, string> = {}): Promise<() => Promise<void>> {
  const home = mkdtempSync(join(tmpdir(), 'rhythm-online-'));
  const env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false', FORCE_COLOR: '0' };
  const made = spawnSync(process.execPath, [wrangler, 'd1', 'migrations', 'apply', 'DB', '--local', '-c', config, '--persist-to', home], { env, encoding: 'utf8' });
  if (made.status !== 0) throw new Error(made.stderr + made.stdout);
  const args = [wrangler, 'dev', '-c', config, '--ip', '127.0.0.1', '--port', String(PORT), '--inspector-port', '0', '--persist-to', home, '--show-interactive-dev-session=false'];
  for (const [name, value] of Object.entries(vars)) args.push('--var', `${name}:${value}`);
  const server = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  for (const out of [server.stdout, server.stderr]) out.on('data', (d: Buffer) => (log += d));
  const stop = async (): Promise<void> => {
    if (server.exitCode === null) {
      server.kill();
      await new Promise((done) => server.once('exit', done));
    }
    rmSync(home, { recursive: true, force: true });
  };
  for (let i = 0; ; i++) {
    if (await fetch(`${URL_BASE}/health`).then((r) => r.ok, () => false)) return stop;
    if (i > 150 || server.exitCode !== null) {
      await stop();
      throw new Error(`The online server did not start\n${log}`);
    }
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** Knows every video but the ones that start with `gone`. */
function startYouTube(): () => void {
  const server = createServer((req, res) => {
    const id = new URL(new URL(req.url!, URL_BASE).searchParams.get('url')!).searchParams.get('v')!;
    if (id.startsWith('gone')) return void res.writeHead(404).end('Not Found');
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ title: `Song ${id} (Official Video)`, author_name: 'Band - Topic' }));
  }).listen(YOUTUBE_PORT, '127.0.0.1');
  return () => void server.close();
}

/** For vitest: one server for all tests. */
export default async function setup(): Promise<() => Promise<void>> {
  const stopYouTube = startYouTube();
  const stop = await startServer({ OEMBED_URL: `http://127.0.0.1:${YOUTUBE_PORT}/oembed`, TEST_PASS });
  return async () => {
    stopYouTube();
    await stop();
  };
}
