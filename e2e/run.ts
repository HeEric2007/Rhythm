// Plays the built game in real Chrome. Usage: npm run build && npm run test:e2e
// The scenarios are independent and run side by side.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { chromium, type Page } from 'playwright-core';

const PORT = Number(process.env.E2E_PORT ?? 4391);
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

const browser = await chromium.launch({ channel: 'chrome', args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
const problems: string[] = [];

async function open(width: number, height: number, touch = false): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: touch ? 3 : 1, hasTouch: touch, isMobile: touch });
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await page.goto(BASE);
  return page;
}

async function step(name: string, run: () => Promise<void>): Promise<void> {
  const start = performance.now();
  try {
    await run();
  } catch (err) {
    console.error(`FAILED  ${name}`);
    throw err;
  }
  console.log(`ok  ${name} (${Math.round(performance.now() - start)} ms)`);
}

/** 20 seconds of kicks and hats at 120 BPM, as a 16-bit WAV file. */
function wav(): Buffer {
  const rate = 22050;
  const x = new Int16Array(rate * 20);
  for (let i = 0; i < 40; i++) {
    for (let n = 0; n < 4000; n++) {
      const t = n / rate;
      const kick = Math.sin(2 * Math.PI * (55 * t + 6 * (1 - Math.exp(-t * 40)))) * Math.exp(-t * 18);
      const at = Math.round(i * 0.5 * rate) + n;
      if (at < x.length) x[at] += kick * 24000;
      const hat = at + Math.round(rate / 4);
      if (hat < x.length) x[hat] += (((n * 7919) % 201) / 100 - 1) * Math.exp(-t * 90) * 9000;
    }
  }
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + x.byteLength, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(x.byteLength, 40);
  return Buffer.concat([head, Buffer.from(x.buffer)]);
}

async function menus(): Promise<void> {
  const page = await open(1440, 900);
  await step('the start screen gives way to the game', async () => {
    await page.locator('#start').waitFor({ state: 'detached', timeout: 4000 });
    const ms = await page.evaluate(() => performance.now());
    assert(ms < 4000, `took ${Math.round(ms)} ms`);
    assert.equal(await page.locator('.home .wordmark').evaluate((el) => getComputedStyle(el).visibility), 'visible');
  });
  await step('home shows the live stage', async () => {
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
    await page.getByRole('radio', { name: /Easy/ }).waitFor();
  });
  await step('mods are remembered, and say when a run will not count', async () => {
    await page.getByRole('button', { name: 'Mods' }).click();
    await page.getByRole('switch', { name: 'Sudden death' }).check();
    await page.getByRole('switch', { name: 'No long notes' }).check();
    await page.getByText("This won't count as a best").first().waitFor();
    await page.screenshot({ path: `${OUT}mods.png` });
    await page.getByRole('switch', { name: 'No long notes' }).uncheck();
    await page.getByRole('button', { name: 'Done' }).click();
    await page.locator('.mods-summary', { hasText: /^Sudden death$/ }).waitFor();
    await page.getByRole('button', { name: 'Mods' }).click();
    await page.getByRole('slider', { name: 'Song speed' }).fill('0.8');
    await page.getByRole('button', { name: 'Done' }).click();
  });
  await step('a slower song starts, and a miss ends it with sudden death', async () => {
    await page.getByRole('button', { name: /^Play/ }).click();
    await page.getByText('Sudden death, 0.8x song').waitFor();
    await page.getByRole('heading', { name: 'Failed' }).waitFor({ timeout: 8000 });
    await page.waitForTimeout(600);
    await page.keyboard.press('q');
    await page.getByRole('button', { name: 'Mods' }).click();
    await page.getByRole('button', { name: 'Turn everything off' }).click();
    await page.getByRole('button', { name: 'Done' }).click();
  });
  await step('a section can be practised in a loop, at another speed', async () => {
    await page.getByRole('button', { name: 'Practice' }).click();
    const dialog = page.getByRole('dialog', { name: 'Practice' });
    await dialog.getByRole('slider', { name: 'From' }).fill('2');
    await dialog.getByRole('slider', { name: 'To' }).fill('3');
    await dialog.getByText(/^1 bar, /).waitFor();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}practice.png` });
    await dialog.getByRole('slider', { name: 'Song speed' }).fill('1.5');
    await dialog.getByRole('button', { name: 'Start' }).click();
    await page.getByText('Loop 2').waitFor({ timeout: 10000 });
    await page.getByText(/^Last time 0\.00%/).waitFor();
    await page.keyboard.press('Minus');
    await page.locator('.practice output', { hasText: '1.45x' }).waitFor();
    await page.getByText('Loop 3').waitFor({ timeout: 10000 });
    await page.keyboard.press('Escape');
    await page.keyboard.press('q');
    await page.getByRole('button', { name: 'Practice' }).waitFor();
  });
  await step('settings open and keep a change', async () => {
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('switch', { name: 'Show frame rate' }).check();
    await page.screenshot({ path: `${OUT}settings.png` });
    const speed = page.getByRole('dialog').getByRole('slider', { name: 'Note speed' });
    assert.equal(await speed.getAttribute('aria-valuetext'), '1x');
    await speed.fill('1.5');
    assert.equal(await speed.getAttribute('aria-valuetext'), '1.5x');
    await page.getByRole('tab', { name: 'Look' }).click();
    const sakura = page.getByRole('button', { name: 'Sakura' });
    await sakura.click();
    assert.equal(await sakura.getAttribute('aria-pressed'), 'true');
    await page.getByLabel('Lane 1', { exact: true }).fill('#ff3366');
    await page.getByRole('switch', { name: 'Long bars match their notes' }).uncheck();
    await page.getByLabel('Bars', { exact: true }).fill('#33ff99');
    await page.getByRole('group', { name: 'Themes' }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}colors.png` });
    await page.getByRole('tab', { name: 'Notes' }).click();
    await page.getByRole('button', { name: 'Diamonds' }).click();
    await page.getByRole('button', { name: 'Ripples' }).click();
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${OUT}skins.png` });
    await page.getByRole('tab', { name: 'Stage' }).click();
    await page.getByRole('button', { name: 'Neon city' }).click();
    await page.waitForTimeout(1500);
    await page.screenshot({ path: `${OUT}backgrounds.png` });
    await page.getByRole('tab', { name: 'Layout' }).click();
    await page.getByRole('slider', { name: 'Camera angle' }).fill('0.6');
    await page.getByRole('radio', { name: 'Side' }).check();
    await page.getByRole('tab', { name: 'Share' }).click();
    await page.getByRole('button', { name: 'Copy my look' }).click();
    const code = await page.getByLabel('Your look as a code').inputValue();
    assert.match(code, /^RHY-[\w-]{40,110}$/);
    await page.getByLabel('Code of a look').fill(code.slice(0, -3));
    await page.getByText('Part of this look is missing').waitFor();
    await page.getByLabel('Code of a look').fill(code);
    await page.getByText('Diamonds, Effect: Ripples').waitFor();
    await page.screenshot({ path: `${OUT}share.png` });
    await page.getByRole('button', { name: 'Use this look' }).click();
    await page.getByRole('button', { name: 'Undo' }).click();
    await page.getByRole('tab', { name: 'Sound' }).click();
    await page.getByRole('button', { name: 'Hear Clap' }).click();
    await page.getByRole('radio', { name: 'Clap' }).check();
    await page.getByRole('button', { name: 'Done' }).click();
    await page.reload();
    assert.match(await page.evaluate(() => JSON.stringify(localStorage)), /showFps\\*":true/);
    assert.match(await page.evaluate(() => JSON.stringify(localStorage)), /approachMs\\*":500/);
    assert.match(await page.evaluate(() => JSON.stringify(localStorage)), /skin\\*":\\*"diamond.*hitSound\\*":\\*"clap.*camera\\*":0.6,.*side/);
    assert.match(await page.evaluate(() => JSON.stringify(localStorage)), /effect\\*":\\*"ripples.*background\\*":\\*"city/);
    const painted = await page.evaluate(() => ['--lane-0', '--hold-0', '--hold-2', '--lane-1'].map((v) => document.documentElement.style.getPropertyValue(v)));
    assert.deepEqual(painted, ['#ff3366', '#33ff99', '#33ff99', '#8ee6d8']);
  });
}

async function wholeSong(): Promise<void> {
  const page = await open(1280, 800);
  await step('an audio file becomes a chart at the right tempo', async () => {
    await page.locator('input[type=file]').setInputFiles({ name: 'Test Artist - Test Song.wav', mimeType: 'audio/wav', buffer: wav() });
    await page.getByRole('radio', { name: /Easy/ }).waitFor({ timeout: 20000 });
    await page.getByRole('heading', { name: 'Test Song' }).waitFor();
    await page.getByText('120 BPM').waitFor();
  });
  await step('playing it to the end reaches the results', async () => {
    await page.keyboard.press('Enter');
    const end = Date.now() + 40_000;
    for (let i = 0; Date.now() < end && !(await page.locator('.grade').count()); i++) {
      await page.keyboard.press('dfjk'[i % 4], { delay: 30 });
      await page.waitForTimeout(40);
    }
    await page.locator('.grade').waitFor({ timeout: 1000 });
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${OUT}results.png` });
    const score = Number((await page.locator('.score').textContent())?.replace(/\D/g, ''));
    assert(score > 0 && score < 1_000_000, `score ${score}`);
  });
  await step('the run can be watched again, and counts only once', async () => {
    const shown = await page.locator('.score').textContent();
    const kept = await page.evaluate(() => JSON.stringify(localStorage));
    await page.getByRole('button', { name: 'Watch replay' }).click();
    await page.getByText('Normal, replay').waitFor();
    await page.waitForTimeout(6000);
    await page.screenshot({ path: `${OUT}replay.png` });
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Stop watching' }).click();
    await page.locator('.grade').waitFor();
    await page.waitForTimeout(1200);
    assert.equal(await page.locator('.score').textContent(), shown);
    assert.equal(await page.evaluate(() => JSON.stringify(localStorage)), kept);
  });
  await step('the song is saved on the device, and so is its best run', async () => {
    await page.goto(BASE);
    await page.locator('.track', { hasText: 'Test Song' }).click();
    await page.getByRole('button', { name: 'Watch best run' }).waitFor({ timeout: 20000 });
    await page.screenshot({ path: `${OUT}song-replay.png` });
    await page.goto(BASE);
  });
  await step('the profile has the best run on it, and takes a name and a look', async () => {
    await page.getByRole('button', { name: /your profile/ }).click();
    await page.locator('.tile', { hasText: 'Test Song' }).waitFor();
    await page.getByRole('button', { name: 'Edit profile' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit profile' });
    await dialog.getByLabel('Name').fill('Mika');
    await dialog.getByRole('button', { name: 'Ghost' }).click();
    await dialog.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('heading', { name: 'Mika' }).waitFor();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}profile.png` });
    await page.goto(BASE);
  });
  await step('the notes can follow the drums, and the song remembers it', async () => {
    await page.locator('.track', { hasText: 'Test Song' }).click();
    await page.getByRole('button', { name: 'Change the chart' }).click();
    await page.getByRole('radio', { name: 'Vocals' }).check();
    await page.getByText('There is no clear voice').waitFor({ timeout: 20000 });
    assert(await page.getByRole('radio', { name: 'Everything' }).isChecked());
    await page.getByRole('radio', { name: 'Drums' }).check();
    await page.getByText('The notes follow the kick').waitFor({ timeout: 20000 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${OUT}tune-drums.png` });
    await page.getByRole('button', { name: 'Done' }).click();
    const notes = await page.locator('.diff-info').allTextContents();
    await page.goto(BASE);
    await page.locator('.track', { hasText: 'Test Song' }).click();
    await page.getByText('Notes follow the drums').waitFor();
    assert.deepEqual(await page.locator('.diff-info').allTextContents(), notes);
    await page.goto(BASE);
  });
  await step('a shared chart becomes a song of its own', async () => {
    await page.locator('.track', { hasText: 'Test Song' }).click();
    await page.getByRole('button', { name: 'Change the chart' }).click();
    await page.getByRole('slider', { name: 'Notes', exact: true }).fill('-1');
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Share chart' }).click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save chart file' }).click()]);
    assert.equal(download.suggestedFilename(), 'Test Song.rhythm');
    const file = { name: 'Test Song.rhythm', mimeType: 'application/octet-stream', buffer: await readFile(await download.path()) };
    await page.goto(BASE);
    await page.locator('input[type=file]').setInputFiles(file);
    await page.getByText('Shared chart, with scores of its own.').waitFor();
    await page.getByText('Notes follow the drums, fewer notes').waitFor();
    assert.equal(await page.getByText('Not played').count(), 4);
    await page.goto(BASE);
    await page.locator('.track').nth(1).waitFor();
  });
}

async function phone(): Promise<void> {
  const page = await open(390, 844, true);
  await step('phone layout has no sideways scroll and takes touch', async () => {
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${OUT}phone-home.png` });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert(overflow <= 0, `overflows by ${overflow}px`);
    await page.getByRole('button', { name: 'Try the demo song' }).tap();
    await page.getByRole('radio', { name: /Easy/ }).waitFor({ timeout: 20000 });
    await page.screenshot({ path: `${OUT}phone-song.png`, fullPage: true });
    await page.getByRole('button', { name: /^Play/ }).tap();
    await page.waitForTimeout(6000);
    await page.touchscreen.tap(60, 700);
    await page.screenshot({ path: `${OUT}phone-play.png` });
  });
}

try {
  await Promise.all([menus(), wholeSong(), phone()]);
  assert.deepEqual(problems, [], 'errors in the browser console');
  console.log(`All good. Screenshots are in ${OUT}`);
} finally {
  await browser.close();
  server.kill();
}
