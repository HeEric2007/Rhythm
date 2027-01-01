// Runs the desktop app and plays the demo in it. Usage: node e2e/app.ts [path to the packed program] [--youtube=<video id>]
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron } from 'playwright-core';

const args = process.argv.slice(2);
const program = args.find((a) => !a.startsWith('--'));
const video = args.find((a) => a.startsWith('--youtube='))?.split('=')[1];
const out = resolve(import.meta.dirname, 'output');
mkdirSync(out, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'rhythm-app-'));
/** Not the port of the real app, which may be running on this computer. */
const PORT = process.env.RHYTHM_PORT ?? '47639';
const env = { ...process.env, RHYTHM_DATA: data, RHYTHM_PORT: PORT } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;

const started = performance.now();
const ok = (what: string): void => console.log(`ok  ${what} (${Math.round(performance.now() - started)} ms since the start)`);
const launch = () => _electron.launch({ executablePath: program && resolve(program), args: program ? [] : ['.'], env, timeout: 60_000 });

let app = await launch();
try {
  let page = await app.firstWindow();
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.getByRole('heading', { name: 'Play any song' }).waitFor();
  ok('the window opens');

  const info = await page.evaluate(async () => ({
    health: await (await fetch('/api/health')).json(),
    app: await (await fetch('/api/app')).json(),
    isolated: crossOriginIsolated,
    origin: location.origin,
    node: typeof (globalThis as { process?: unknown }).process,
  }));
  assert.equal(info.health.youtube, true, 'yt-dlp is ready');
  assert.equal(info.origin, `http://127.0.0.1:${PORT}`);
  assert.equal(info.isolated, true);
  assert.equal(info.node, 'undefined', 'the page has no access to the system');
  assert.match(info.app.ytdlp, /^\d{4}\./);
  assert.equal((await fetch(`${info.origin}/api/health`)).status, 403, 'other programs are kept out');
  ok(`the server runs, with yt-dlp ${info.app.ytdlp}`);

  if (video) {
    await page.getByLabel('YouTube link').fill(`https://www.youtube.com/watch?v=${video}`);
    await page.getByRole('button', { name: 'Make chart' }).click();
    await page.getByRole('radio', { name: /Easy/ }).or(page.locator('.form-error:not(:empty)')).first().waitFor({ timeout: 120_000 });
    assert.equal(await page.locator('.form-error').textContent({ timeout: 500 }).catch(() => ''), '', 'the link loads');
    ok('a YouTube link becomes a chart');
    await page.screenshot({ path: join(out, 'app-youtube.png') });
    await page.getByRole('button', { name: 'Back' }).click();
  }

  await page.getByRole('button', { name: 'Try the demo song' }).click();
  await page.getByRole('button', { name: 'Watch it played' }).click({ timeout: 30_000 });
  await page.waitForTimeout(5000);
  await page.screenshot({ path: join(out, 'app-play.png') });
  await page.evaluate(() => localStorage.setItem('kept', 'yes'));
  assert.deepEqual(problems, []);
  ok('the demo plays');

  await app.close();
  app = await launch();
  page = await app.firstWindow();
  await page.getByRole('heading', { name: 'Play any song' }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('kept')), 'yes');
  ok('scores and settings are still there after a restart');
} finally {
  await app.close();
  rmSync(data, { recursive: true, force: true });
}
