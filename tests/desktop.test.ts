import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Downloader } from '../desktop/downloader.ts';
import { isNewer } from '../src/app/version.ts';
import { programIn } from '../scripts/ytdlp.ts';

it('compares releases by number, not by letters', () => {
  expect(isNewer('v1.10.0', '1.9.3')).toBe(true);
  expect(isNewer('v1.0.0', '1.0.0')).toBe(false);
  expect(isNewer('v1.0.1', '1.1.0')).toBe(false);
  expect(isNewer('v2', '1.9.9')).toBe(true);
});

describe('the yt-dlp of the app', () => {
  let dir: string;
  const before = process.env.YTDLP_PATH;
  const install = (tag: string): void => {
    mkdirSync(join(dir, 'home', tag), { recursive: true });
    writeFileSync(programIn(join(dir, 'home', tag)), '');
  };
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rhythm-dl-'));
    mkdirSync(join(dir, 'bundled'));
    writeFileSync(join(dir, 'bundled', 'version.txt'), '2026.10.01\n');
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    if (before === undefined) delete process.env.YTDLP_PATH;
    else process.env.YTDLP_PATH = before;
  });

  it('keeps a downloaded version that is newer than the one in the app, and clears out the rest', async () => {
    install('2026.09.01');
    install('2026.11.05');
    mkdirSync(join(dir, 'home', 'tmp-broken'));
    const d = new Downloader(join(dir, 'home'), join(dir, 'bundled'));
    await d.prepare();
    expect(d.version).toBe('2026.11.05');
    expect(process.env.YTDLP_PATH).toBe(programIn(join(dir, 'home', '2026.11.05')));
    expect(readdirSync(join(dir, 'home'))).toEqual(['2026.11.05']);
  });

  it('stays with the old version when the one in the app is damaged', async () => {
    install('2026.09.01');
    writeFileSync(join(dir, 'bundled', 'yt-dlp.zip'), 'not a zip, but long enough to look for its end');
    const d = new Downloader(join(dir, 'home'), join(dir, 'bundled'));
    await d.prepare();
    expect(d.version).toBe('2026.09.01');
    expect(existsSync(process.env.YTDLP_PATH!)).toBe(true);
  });
});
