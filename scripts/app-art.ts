/** Draws the app icon and the window of the Mac installer into build/. Usage: node scripts/app-art.ts */
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';

const out = resolve(import.meta.dirname, '..', 'build');
mkdirSync(out, { recursive: true });
const icon = readFileSync(resolve(out, '..', 'public', 'icon.svg'), 'utf8');
const font = readFileSync(resolve(out, '..', 'node_modules/@fontsource-variable/archivo/files/archivo-latin-standard-normal.woff2')).toString('base64');

const browser = await chromium.launch({ channel: 'chrome' });
async function draw(name: string, width: number, height: number, scale: number, html: string): Promise<void> {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  await page.setContent(`<style>@font-face{font-family:A;src:url(data:font/woff2;base64,${font});font-weight:100 900;font-stretch:62% 125%}*{margin:0}body{font-family:A;overflow:hidden}</style>${html}`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${out}/${name}`, omitBackground: true });
  await page.close();
}

// Apple's icon grid: the shape fills 824 of 1024 points and has a soft shadow.
await draw('icon.png', 1024, 1024, 1, `<div style="width:824px;height:824px;margin:100px;filter:drop-shadow(0 10px 18px #0006)">${icon}</div>`);
// Finder writes the file names in black, so this has to be light.
const installer = `<div style="width:600px;height:420px;background:linear-gradient(#eef3ff,#d3e0ff);color:#131a2b;text-align:center;position:relative">
  <h1 style="padding-top:38px;font-size:25px;font-weight:800;font-stretch:118%;letter-spacing:-.02em">Drag Rhythm onto Applications</h1>
  <svg style="position:absolute;left:236px;top:166px" width="128" height="48" fill="none" stroke="#2f6fe0" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 24H118M98 6l20 18-20 18"/></svg>
  <p style="position:absolute;inset:auto 0 34px;font-size:14px;line-height:1.5;color:#3b4766">Then open Rhythm from Applications.<br>Your Mac says it can't check the app? Help: <b>heeric2007.github.io/Rhythm/#mac</b></p></div>`;
await Promise.all([draw('dmg.png', 600, 420, 1, installer), draw('dmg@2x.png', 600, 420, 2, installer)]);
await browser.close();
