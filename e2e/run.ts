// Plays the built game in real Chrome. Usage: npm run build && npm run test:e2e
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium, type Page } from 'playwright-core';

const PORT = 4391;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = new URL('./output/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const server = spawn(process.execPath, ['server/index.ts'], {
  env: { ...process.env, NODE_ENV: 'production', PORT: String(PORT), HOST: '127.0.0.1' },
  stdio: 'inherit',
});
for (let i = 0; ; i++) {
  if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) break;
  if (i > 50) throw new Error('The server did not start');
  await new Promise((r) => setTimeout(r, 100));
}

const browser = await chromium.launch({ channel: 'chrome', args: ['--autoplay-policy=no-user-gesture-required'] });
const problems: string[] = [];

async function open(width: number, height: number, touch = false): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: touch ? 3 : 1, hasTouch: touch, isMobile: touch });
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  return page;
}

async function step(name: string, run: () => Promise<void>): Promise<void> {
  const start = performance.now();
  await run();
  console.log(`ok  ${name} (${Math.round(performance.now() - start)} ms)`);
}

try {
  const page = await open(1440, 900);

  await step('home shows the live stage', async () => {
    await page.goto(BASE);
    await page.waitForTimeout(3500);
    await page.screenshot({ path: `${OUT}home.png` });
  });

  await step('a bad link explains itself', async () => {
    await page.getByLabel('YouTube link').fill('https://example.com/nope');
    await page.getByRole('button', { name: 'Make chart' }).click();
    await page.getByText("doesn't look like a YouTube link").waitFor();
  });

  await step('the demo song loads', async () => {
    await page.getByRole('button', { name: 'Try the demo song' }).click();
    await page.getByRole('radio', { name: /Easy/ }).waitFor({ timeout: 20000 });
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${OUT}song.png` });
  });

  await step('autoplay runs and Escape pauses', async () => {
    await page.locator('.diff', { hasText: 'Expert' }).click();
    await page.getByRole('button', { name: 'Watch it played' }).click();
    await page.waitForTimeout(9000);
    await page.screenshot({ path: `${OUT}play.png` });
    await page.keyboard.press('Escape');
    await page.getByRole('heading', { name: 'Paused' }).waitFor();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}pause.png` });
    await page.keyboard.press('q');
    await page.getByRole('button', { name: 'Play', exact: false }).first().waitFor();
  });

  await step('a full song reaches the results', async () => {
    await page.locator('.diff', { hasText: 'Normal' }).click();
    await page.keyboard.press('Enter');
    const end = Date.now() + 120_000;
    const keys = ['d', 'f', 'j', 'k'];
    for (let i = 0; Date.now() < end && !(await page.locator('.grade').count()); i++) {
      await page.keyboard.press(keys[i % 4], { delay: 30 });
      await page.waitForTimeout(60);
    }
    await page.locator('.grade').waitFor({ timeout: 1000 });
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${OUT}results.png` });
    const score = Number((await page.locator('.score').textContent())?.replace(/\D/g, ''));
    assert(score > 0 && score < 1_000_000, `score ${score}`);
  });

  await step('settings open and keep a change', async () => {
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('switch', { name: 'Show frame rate' }).check();
    await page.screenshot({ path: `${OUT}settings.png` });
    await page.getByRole('button', { name: 'Done' }).click();
    await page.reload();
    assert.match((await page.evaluate(() => JSON.stringify(localStorage)))!, /showFps\\*":true/);
  });

  const phone = await open(390, 844, true);
  await step('phone layout has no sideways scroll and takes touch', async () => {
    await phone.goto(BASE);
    await phone.waitForTimeout(2500);
    await phone.screenshot({ path: `${OUT}phone-home.png` });
    const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert(overflow <= 0, `overflows by ${overflow}px`);
    await phone.getByRole('button', { name: 'Try the demo song' }).tap();
    await phone.getByRole('radio', { name: /Easy/ }).waitFor({ timeout: 20000 });
    await phone.screenshot({ path: `${OUT}phone-song.png`, fullPage: true });
    await phone.getByRole('button', { name: /^Play/ }).tap();
    await phone.waitForTimeout(6000);
    await phone.touchscreen.tap(60, 700);
    await phone.screenshot({ path: `${OUT}phone-play.png` });
  });

  assert.deepEqual(problems, [], 'errors in the browser console');
  console.log(`All good. Screenshots are in ${OUT}`);
} finally {
  await browser.close();
  server.kill();
}
