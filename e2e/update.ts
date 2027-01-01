// Updates the desktop app from a pretended release on this computer. Usage: node e2e/update.ts [path to the packed program]
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';
import electron from 'electron';
import { makeUpdate } from '../scripts/update-zip.ts';

const program = process.argv[2];
const out = resolve(import.meta.dirname, 'output');
mkdirSync(out, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'rhythm-update-'));
const PORT = process.env.RHYTHM_PORT ?? '47639';
const DEBUG = String(Number(PORT) + 1);
const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const started = performance.now();
const ok = (what: string): void => console.log(`ok  ${what} (${Math.round(performance.now() - started)} ms since the start)`);

// ---------- the release

let release: { version: string; zip: Buffer; digest?: string } | null = null;
const github = createServer((req, res) => {
  if (!release) return void res.writeHead(404).end();
  if (req.url === '/releases/latest') {
    const digest = release.digest ?? createHash('sha256').update(release.zip).digest('hex');
    const assets = [{ name: 'Rhythm-Update.zip', size: release.zip.length, digest: `sha256:${digest}` }];
    return void res.end(JSON.stringify({ tag_name: `v${release.version}`, body: '**Play together**\n- Parties with friends\n- Profiles and leaderboards', assets }));
  }
  if (req.url === `/releases/download/v${release.version}/Rhythm-Update.zip`) return void res.end(release.zip);
  res.writeHead(404).end();
}).listen(0, '127.0.0.1');
await new Promise((done) => github.once('listening', done));

// ---------- the app, which starts itself again and so can not be held by Playwright

const env = { ...process.env, RHYTHM_DATA: data, RHYTHM_PORT: PORT, RHYTHM_UPDATES: `http://127.0.0.1:${(github.address() as AddressInfo).port}` } as Record<string, string>;
delete env.ELECTRON_RUN_AS_NODE;
let child: ChildProcess;
let browser = null as Browser | null;

function launch(): void {
  const args = [`--remote-debugging-port=${DEBUG}`, ...(program ? [] : ['.'])];
  child = spawn(program ? resolve(program) : (electron as unknown as string), args, { env, stdio: ['ignore', 'ignore', 'ignore'] });
}
/** The window of whatever is running now. */
async function connect(ready: (page: Page) => Promise<unknown>): Promise<Page> {
  for (const end = Date.now() + 60_000; ; await sleep(150)) {
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${DEBUG}`, { timeout: 2000 });
      const page = browser.contexts()[0].pages().find((p) => p.url().includes(PORT));
      if (page) {
        await ready(page);
        return page;
      }
      await browser.close();
    } catch (error) {
      await browser?.close().catch(() => {});
      if (Date.now() > end) throw error;
    }
  }
}
const version = (page: Page): Promise<string> => page.evaluate(async () => ((await (await fetch('/api/app')).json()) as { version: string }).version);
const running = (wanted: string) => async (page: Page): Promise<void> => {
  page.setDefaultTimeout(20_000);
  const found = await Promise.race([version(page), sleep(3000).then(() => 'no answer')]);
  if (found !== wanted) throw new Error(`This is ${found}, not ${wanted}`);
};
async function quit(): Promise<void> {
  const session = await browser!.newBrowserCDPSession();
  await session.send('Browser.close').catch(() => {});
  await browser!.close().catch(() => {});
  browser = null;
  for (let i = 0; i < 100; i++) {
    if (!(await fetch(`http://127.0.0.1:${DEBUG}/json/version`).then(() => true, () => false))) return sleep(300);
    await sleep(100);
  }
  throw new Error('The app does not close');
}

const downloads = (): string[] => readdirSync(join(data, 'game')).filter((name) => /^\d/.test(name));
const card = (page: Page) => page.locator('.update');
async function update(page: Page, to: string): Promise<void> {
  await card(page).getByText(`Rhythm ${to} is ready`).waitFor();
  await card(page).getByRole('button', { name: 'Update' }).click();
}

try {
  release = { version: '99.0.0', zip: makeUpdate({ version: '99.0.0' }), digest: '0'.repeat(64) };
  launch();
  let page = await connect((p) => p.getByRole('heading', { name: 'Play any song' }).waitFor());
  page.setDefaultTimeout(20_000);
  const first = await version(page);
  await page.evaluate(() => localStorage.setItem('kept', 'yes'));
  await update(page, '99.0.0');
  await card(page).getByText('The download was damaged').waitFor();
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(out, 'update-failed.png') });
  ok(`${first} throws a download with the wrong checksum away`);

  delete release.digest;
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Check for updates' }).click();
  await page.getByText('Rhythm 99.0.0 is ready. You can get it').waitFor();
  await page.screenshot({ path: join(out, 'update-settings.png') });
  await page.getByRole('button', { name: 'Done' }).click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(out, 'update-ready.png') });
  const before = performance.now();
  await update(page, '99.0.0');
  page = await connect(running('99.0.0'));
  await card(page).getByText('Updated to 99.0.0').waitFor();
  ok(`one click leads to the new version, ${Math.round(performance.now() - before)} ms later`);
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(out, 'update-done.png') });
  assert.equal(await page.evaluate(() => localStorage.getItem('kept')), 'yes');
  assert.equal(new URL(page.url()).port, PORT);
  ok('scores and settings are still there');

  release = { version: '99.1.0', zip: makeUpdate({ version: '99.1.0', files: { 'dist-app/main.js': 'throw new Error("This version is broken");' } }) };
  await quit();
  launch();
  page = await connect(running('99.0.0'));
  ok('the next start is the new version too');
  await update(page, '99.1.0');
  await sleep(1000);
  page = await connect(running('99.0.0'));
  await card(page).getByText('Back on Rhythm 99.0.0').waitFor();
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(out, 'update-back.png') });
  ok('a version that does not load is gone again without a click');

  release = { version: '99.2.0', zip: makeUpdate({ version: '99.2.0', files: { 'dist/index.html': '<!doctype html><title>Nothing</title>' } }) };
  await quit();
  launch();
  page = await connect(running('99.0.0'));
  await update(page, '99.2.0');
  await connect(running('99.2.0'));
  await sleep(5500);
  await quit();
  release = null;
  launch();
  page = await connect(running('99.0.0'));
  await card(page).getByText('Back on Rhythm 99.0.0').waitFor();
  assert.deepEqual(downloads(), ['99.0.0']);
  assert.equal(await page.evaluate(() => localStorage.getItem('kept')), 'yes');
  ok('a version that shows nothing is not started again');

  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Check for updates' }).click();
  await page.getByText('GitHub did not answer').waitFor();
  ok('without a connection the game runs, and says what is wrong');
  await quit();
} catch (error) {
  await browser?.contexts()[0]?.pages()[0]?.screenshot({ path: join(out, 'update-error.png') }).catch(() => {});
  throw error;
} finally {
  if (browser) await quit().catch(() => {});
  child!.kill();
  github.close();
  await sleep(300);
  rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
