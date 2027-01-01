// Plays a song together in real Chrome, against the online server on this computer, or with --live the real one.
// Usage: npm run test:party [-- --players=4] [--live]
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { call, join as signUp } from '../online/test/client.ts';
import { LIVE, startServer, TEST_PASS, URL_BASE } from '../online/test/server.ts';
import { ACCENTS, PICTURE_IDS } from '../src/online/portraits.ts';

const count = Number(process.argv.find((a) => a.startsWith('--players='))?.slice(10) ?? 2);
const root = resolve(import.meta.dirname, '..');
const out = join(root, 'e2e/output');
mkdirSync(out, { recursive: true });

// The page and its security headers have to know the server, so this test has a build of its own.
process.env.VITE_ONLINE_URL = URL_BASE;
const dist = mkdtempSync(join(tmpdir(), 'rhythm-party-'));
const built = spawnSync(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build', '--outDir', dist, '--emptyOutDir', '--logLevel', 'warn'], { cwd: root, stdio: 'inherit' });
assert.equal(built.status, 0);
const { createStatic, setSecurityHeaders } = await import('../server/static.ts');
const serve = createStatic(dist);
const web = createServer((req, res) => {
  setSecurityHeaders(res);
  void serve(req, res);
}).listen(0, '127.0.0.1');
await new Promise((done) => web.once('listening', done));
const base = `http://127.0.0.1:${(web.address() as AddressInfo).port}/`;
const stopOnline = LIVE ? undefined : await startServer({ TEST_PASS });
const players = await Promise.all(
  Array.from({ length: count }, async (_, i) => {
    const profile = { name: `Player ${i + 1}`, picture: PICTURE_IDS[i + 1], accent: ACCENTS[i % ACCENTS.length] };
    return { profile, account: await signUp(profile.name, profile) };
  }),
);

/** Runs in the page: notes when the song was started on the audio device, and keeps its connections. */
function spy([account, profile]: string[]): void {
  if (!localStorage.getItem('rhythm.profile')) {
    localStorage.setItem('rhythm.online', account);
    localStorage.setItem('rhythm.profile', profile);
  }
  const w = window as unknown as { music?: { ctx: AudioContext; when: number; offset: number; rate: number }; sockets: WebSocket[] };
  w.sockets = [];
  const { start } = AudioBufferSourceNode.prototype;
  AudioBufferSourceNode.prototype.start = function (when = 0, offset = 0, ...rest: number[]) {
    if (this.buffer && this.buffer.duration > 20 && !rest.length) w.music = { ctx: this.context as AudioContext, when, offset, rate: this.playbackRate.value };
    return start.call(this, when, offset, ...rest);
  };
  window.WebSocket = class extends WebSocket {
    constructor(url: string | URL) {
      super(url);
      w.sockets.push(this);
    }
  };
}

/** Wall clock time at which the first sample of the song was heard, by what the audio device says. */
const heardAt = (page: Page): Promise<number> =>
  page.evaluate(async () => {
    const { ctx, when, offset, rate } = (window as unknown as { music: { ctx: AudioContext; when: number; offset: number; rate: number } }).music;
    const found: number[] = [];
    for (let i = 0; i < 31; i++) {
      const { contextTime, performanceTime } = ctx.getOutputTimestamp();
      found.push(performance.timeOrigin + performanceTime! - (contextTime! - when + offset / rate) * 1000);
      await new Promise((done) => setTimeout(done, 25));
    }
    return found.sort((a, b) => a - b)[15];
  });

const browser = await chromium.launch({ channel: 'chrome', args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
const problems: string[] = [];
const pages: Page[] = [];
let sent = 0;
async function open(i: number, path = ''): Promise<Page> {
  const phone = i % 2 === 1;
  const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  page.on('request', (r) => void (r.method() === 'POST' && r.url().endsWith('/scores') && sent++));
  await page.addInitScript(spy, [JSON.stringify(players[i].account), JSON.stringify(players[i].profile)]);
  await page.goto(base + path);
  pages.push(page);
  return page;
}
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' });

async function step(name: string, run: () => Promise<string | void>): Promise<void> {
  const start = performance.now();
  try {
    const found = await run();
    console.log(`ok  ${name}${found ? `: ${found}` : ''} (${Math.round(performance.now() - start)} ms)`);
  } catch (err) {
    console.error(`FAILED  ${name}`);
    for (const [i, page] of pages.entries()) await page.screenshot({ path: `${out}/party-failed-${i}.png` });
    throw err;
  }
}

try {
  const host = await open(0);
  let code = '';
  await step('a party starts, and friends come in by code and by link', async () => {
    await button(host, 'Play together').click();
    await button(host, 'Start a party').click();
    code = (await host.locator('.code span').first().textContent())!;
    for (let i = 1; i < count; i++) {
      const byLink = i % 2 === 0;
      const friend = await open(i, byLink ? `#party=${code}` : '');
      if (!byLink) {
        await button(friend, 'Play together').tap();
        await friend.getByLabel('Join with a code').fill(` ${code.slice(0, 2)} ${code.slice(2)}`.toLowerCase());
      }
      await button(friend, 'Join').click();
      await friend.locator('.code').waitFor();
    }
    await host.getByText(`${count} of 8`).waitFor();
  });
  await step('everyone gets the song and is ready', async () => {
    await button(host, 'Choose a song').click();
    await button(host, /demo song/).click();
    await button(host, 'Mods').click();
    await host.getByRole('slider', { name: 'Song speed' }).fill('1.5');
    await button(host, 'Done').click();
    await host.locator('.party-mods', { hasText: '1.5x song' }).waitFor();
    for (const friend of pages.slice(1)) {
      await friend.locator('.party-mods', { hasText: '1.5x song' }).waitFor();
      await button(friend, 'Ready').click({ timeout: 30_000 });
      await button(friend, 'Hi').click();
    }
    await host.getByText('Everyone is ready').waitFor();
    await host.screenshot({ path: `${out}/party-lobby.png` });
    await pages[1].screenshot({ path: `${out}/party-lobby-phone.png`, fullPage: true });
    assert(await pages[1].evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
  });
  await step('the music starts at the same moment', async () => {
    await button(host, 'Start').click();
    await Promise.all(pages.map((p) => p.waitForFunction(() => 'music' in window, undefined, { timeout: 8000 })));
    await host.waitForTimeout(6500);
    const heard: number[] = [];
    for (const page of pages) heard.push(await heardAt(page));
    const apart = Math.max(...heard) - Math.min(...heard);
    assert(apart < 30, `${apart.toFixed(1)} ms apart`);
    return `${apart.toFixed(1)} ms apart`;
  });
  await step('it goes on behind a menu, without focus and without a connection', async () => {
    await host.keyboard.press('Escape');
    await host.getByText('The song goes on').waitFor();
    await host.evaluate(() => void window.dispatchEvent(new Event('blur')));
    await host.keyboard.press('Escape');
    const friend = pages[1];
    await friend.evaluate(() => (window as unknown as { sockets: WebSocket[] }).sockets.at(-1)!.close());
    await friend.waitForFunction(() => (window as unknown as { sockets: WebSocket[] }).sockets.length === 2, undefined, { timeout: 5000 });
  });
  await step('everyone sees the scores of the others while they play', async () => {
    for (let i = 0; i < 90; i++) await host.keyboard.press('dfjk'[i % 4], { delay: 30 });
    const score = async (page: Page, kind: string): Promise<string | null> => page.locator(`.live-ranking[data-kind="${kind}"] .rank-score`).first().textContent();
    assert.notEqual(await score(host, 'full'), '0');
    await pages[1].locator('.live-ranking p b', { hasText: '2nd' }).waitFor({ timeout: 3000 });
    if (count > 2) assert.notEqual(await score(pages[2], 'full'), '0');
    await host.screenshot({ path: `${out}/party-play.png` });
    await pages[1].screenshot({ path: `${out}/party-play-phone.png` });
  });
  await step('everyone is in the results', async () => {
    for (let i = 0; !(await host.locator('.standing').count()); i++) {
      assert(i < 600, 'the song ends');
      await host.keyboard.press('dfjk'[i % 4], { delay: 30 });
      await host.waitForTimeout(60);
    }
    for (const page of pages) {
      await page.getByText(/wins\.|You win\./).waitFor({ timeout: 20_000 });
      assert.equal(await page.locator('.standing').count(), count);
    }
    await host.getByText('You win.').waitFor();
    await host.getByText('on the leaderboard').waitFor();
    await host.waitForTimeout(800);
    await host.screenshot({ path: `${out}/party-results.png` });
    await pages[1].screenshot({ path: `${out}/party-results-phone.png`, fullPage: true });
    assert.match(await host.evaluate(() => localStorage.getItem('rhythm.scores') ?? ''), /"demo"/, 'the run counts for the player');
  });
  await step('the next song follows straight from the results, with everything as it was', async () => {
    assert.equal(sent, count, 'every run is sent once');
    await button(host, 'Choose the next song').click();
    await button(host, /demo song/).click();
    for (const friend of pages.slice(1)) await button(friend, /^Ready for it/).click();
    await host.getByText('1 win').waitFor();
    await host.getByText('Everyone is ready').waitFor();
    await host.locator('.party-mods', { hasText: '1.5x song' }).waitFor();
    await button(host, 'Start').click();
    for (const page of pages) await button(page, 'Menu').click({ timeout: 8000 });
    for (const page of pages) await button(page, 'Leave the song').click();
  });
  await step('the next one is host when the first leaves', async () => {
    await host.close();
    await pages[1].locator('.seat', { hasText: players[1].profile.name }).getByText('Host').waitFor();
    await pages[1].getByText(`${count - 1} of 8`).waitFor();
  });
  assert.deepEqual(problems, [], 'errors in the browser console');
  await step('whoever has deleted their profile is told, and can start anew', async () => {
    const friend = pages[1];
    await call('DELETE', '/me', { as: players[1].account });
    await friend.evaluate(() => (window as unknown as { sockets: WebSocket[] }).sockets.at(-1)!.close());
    await friend.getByText('This device is not signed in any more.').waitFor();
    await friend.waitForFunction(() => localStorage.getItem('rhythm.online') === 'null');
    await button(friend, 'Start a party').click();
    await friend.getByLabel('Your name').waitFor();
  });
  console.log(`All good. Screenshots are in ${out}`);
} finally {
  await browser.close();
  web.close();
  // Nothing of a test stays on the real server.
  if (LIVE) for (const { account } of players) await call('DELETE', '/me', { as: account });
  await stopOnline?.();
  rmSync(dist, { recursive: true, force: true });
}
