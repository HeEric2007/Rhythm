// Checks the public site as GitHub Pages serves it. Usage: npm run site:build && npm run test:site
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { createStatic } from '../server/static.ts';

const out = resolve(import.meta.dirname, 'output');
mkdirSync(out, { recursive: true });
const serve = createStatic(resolve(import.meta.dirname, '..', 'dist-site'));
const server = createServer((req, res) => {
  // No security headers and no /api: Pages has neither.
  if (!req.url?.startsWith('/Rhythm/')) return void res.writeHead(404).end();
  req.url = req.url.slice('/Rhythm'.length);
  void serve(req, res);
}).listen(0, '127.0.0.1');
await new Promise((done) => server.once('listening', done));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/Rhythm/`;
const AGENT = {
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36',
  phone: 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Mobile Safari/537.36',
};

const browser = await chromium.launch({ channel: 'chrome', args: ['--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
const problems: string[] = [];
async function open(kind: keyof typeof AGENT, path = ''): Promise<Page> {
  const phone = kind === 'phone';
  const context = await browser.newContext({ userAgent: AGENT[kind], viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 800 }, hasTouch: phone, isMobile: phone });
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  // The release itself is not part of this test.
  await page.route('https://github.com/**', (route) => route.fulfill({ status: 200, headers: { 'Content-Disposition': 'attachment; filename=x' }, body: 'x' }));
  await page.goto(base + path);
  return page;
}

async function computer(kind: 'mac' | 'windows', label: string, file: string, count: number): Promise<void> {
  const page = await open(kind);
  const link = page.getByRole('link', { name: `Download for ${label}` });
  assert.match((await link.getAttribute('href'))!, new RegExp(`/releases/latest/download/${file}$`));
  assert.equal(await page.getByLabel('YouTube link').count(), 0);
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}/site-${kind}.png` });
  const download = page.waitForEvent('download');
  await link.click();
  await download;
  await page.getByText('Your download has started').waitFor();
  assert.equal(await page.locator('.steps li').count(), count);
  assert.equal(new URL(page.url()).hash, `#${kind}`);
  for (const image of await page.locator('.steps img').all()) {
    await image.scrollIntoViewIfNeeded();
    await image.evaluate((el: HTMLImageElement) => el.decode());
  }
  await page.evaluate(() => scrollTo(0, 0));
  await page.waitForTimeout(500); // the fade between screens
  await page.screenshot({ path: `${out}/site-${kind}-steps.png`, fullPage: true });
  console.log(`ok  ${label}: the download starts and the steps follow`);
}

async function phone(): Promise<void> {
  const page = await open('phone');
  await page.getByText('The app is for').waitFor();
  await page.waitForTimeout(2000);
  await page.screenshot({ path: `${out}/site-phone.png`, fullPage: true });
  await page.getByRole('button', { name: 'Try the demo song' }).tap();
  await page.getByRole('radio', { name: /Easy/ }).waitFor({ timeout: 20_000 });
  const guide = await open('phone', '#mac');
  const settings = await guide.getByRole('link', { name: 'Open Privacy & Security' }).getAttribute('href');
  assert.equal(settings, 'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Security');
  assert(await guide.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
  await guide.screenshot({ path: `${out}/site-phone-steps.png` });
  await guide.getByRole('link', { name: 'I have Windows' }).tap();
  await guide.getByRole('heading', { name: 'Rhythm for Windows' }).waitFor();
  await guide.getByRole('button', { name: 'Back' }).tap();
  await guide.getByRole('heading', { name: 'Play any song' }).waitFor();
  console.log('ok  phone: the demo loads, and links lead to the steps');
}

try {
  await Promise.all([computer('mac', 'Mac', 'Rhythm-Mac.dmg', 4), computer('windows', 'Windows', 'Rhythm-Windows.exe', 3), phone()]);
  assert.deepEqual(problems, [], 'errors in the browser console');
} finally {
  await browser.close();
  server.close();
}
