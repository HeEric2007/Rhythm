import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const PORT = Number(process.env.ONLINE_PORT ?? 8790);
export const URL_BASE = `http://127.0.0.1:${PORT}`;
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

export default startServer;
