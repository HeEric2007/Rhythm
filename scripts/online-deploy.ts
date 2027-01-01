// Puts the online server on Cloudflare: npm run online:deploy. Sign in once with `npx wrangler login`.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
function wrangler(...args: string[]): string {
  const run = spawnSync(process.execPath, [join(root, 'node_modules/wrangler/bin/wrangler.js'), ...args, '-c', join(root, 'online/wrangler.jsonc')], {
    cwd: root, encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
  });
  process.stdout.write(run.stdout);
  if (run.status !== 0) process.exit(run.status ?? 1);
  return run.stdout;
}

// The first time, this also creates the database, which the next step fills.
const url = /https:\/\/\S+\.workers\.dev/.exec(wrangler('deploy'))?.[0];
wrangler('d1', 'migrations', 'apply', 'DB', '--remote');
if (url) console.log(`\nThe online server is at ${url}\nIt belongs in ONLINE_URL in src/app/links.ts.`);
