import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MANIFEST, sha256, Versions } from '../desktop/versions.ts';
import { GAME_FILE, INSTALLER_FILE, plainNotes, Updater, type UpdaterOptions } from '../desktop/updater.ts';
import { readZip, unzip } from '../scripts/unzip.ts';
import { zip } from '../scripts/zip.ts';

const SHELL = '45.1';
let dir: string;
let server: Server;
let base: string;
let assets: Record<string, Buffer>;
/** Digests that are not those of the files. */
let lies: Record<string, string>;
let release: Record<string, unknown>;
let redirect: string | null;
let asked: string[];

function game(version: string, shell = SHELL, extra: Record<string, string> = {}): Buffer {
  const files = new Map(Object.entries({ 'package.json': '{}', 'dist/index.html': 'page', 'dist-app/main.js': 'code' }).map(([k, v]) => [k, Buffer.from(v)]));
  const hashes = Object.fromEntries([...files].map(([path, data]) => [path, sha256(data)]));
  files.set(MANIFEST, Buffer.from(JSON.stringify({ version, shell, files: hashes })));
  for (const [path, text] of Object.entries(extra)) files.set(path, Buffer.from(text));
  return zip(files);
}
const make = (more: Partial<UpdaterOptions> = {}): Updater =>
  new Updater({ version: '1.2.0', shell: SHELL, home: join(dir, 'game'), temp: dir, broken: [], platform: 'darwin', testServer: base, ...more });

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  dir = mkdtempSync(join(tmpdir(), 'rhythm-u-'));
  assets = { [GAME_FILE]: game('1.3.0') };
  lies = {};
  release = { tag_name: 'v1.3.0', body: '## New\n- **Parties** with [friends](https://x.y)' };
  redirect = null;
  asked = [];
  server = createServer((req, res) => {
    asked.push(req.url!);
    if (req.url === '/releases/latest') {
      const list = Object.entries(assets).map(([name, data]) => ({ name, size: data.length, digest: `sha256:${lies[name] ?? sha256(data)}`, browser_download_url: 'https://evil.example/x' }));
      return void res.end(JSON.stringify({ ...release, assets: list }));
    }
    const name = req.url!.replace('/releases/download/v1.3.0/', '');
    if (redirect && !req.url!.startsWith('/moved')) return void res.writeHead(302, { Location: redirect }).end();
    const data = assets[name] ?? assets[GAME_FILE];
    res.end(data);
  }).listen(0, '127.0.0.1');
  await new Promise((done) => server.once('listening', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => {
  server.close();
  server.closeAllConnections();
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('an update', () => {
  it('is fetched with the check, put in place on request, and then started', async () => {
    redirect = '/moved/x';
    const u = make();
    await u.check();
    expect(u.update).toMatchObject({ version: '1.3.0', kind: 'game', step: 'offered', notes: 'New\nParties with friends' });
    expect(existsSync(join(dir, 'game'))).toBe(false);
    server.close();
    server.closeAllConnections(); // from here on it works offline
    await u.get();
    expect(u.update?.step).toBe('ready');
    expect(readdirSync(join(dir, 'game'))).toEqual(['1.3.0']);
    expect(new Versions(join(dir, 'game'), { version: '1.2.0', root: '' }, SHELL).game.version).toBe('1.3.0');
  });

  it('is not offered when there is nothing newer, or when it has failed here', async () => {
    const same = make({ version: '1.3.0' });
    await same.check();
    expect([same.update, same.reached]).toEqual([null, true]);
    const again = make({ broken: ['1.3.0'] });
    await again.check();
    expect([again.update, again.broken]).toEqual([null, '1.3.0']);
  });

  it('with another checksum is thrown away', async () => {
    lies[GAME_FILE] = '0'.repeat(64);
    const u = make();
    await u.check();
    expect(u.update?.step).toBe('offered');
    await u.get();
    expect(u.update).toMatchObject({ step: 'failed', error: 'The download was damaged, so it was thrown away. Try again.' });
    expect(existsSync(join(dir, 'game'))).toBe(false);
    delete lies[GAME_FILE];
    await u.check();
    await u.get();
    expect(u.update?.step).toBe('ready');
  });

  it.each([
    ['a file that is not in the list', () => game('1.3.0', SHELL, { 'dist/more.js': 'x' })],
    ['a path that leads out', () => game('1.3.0', SHELL, { '../out.js': 'x' })],
    ['a changed file', () => game('1.3.0', SHELL, { 'dist/index.html': 'other' })],
    ['another version inside', () => game('1.4.0')],
    ['no zip at all', () => Buffer.alloc(3000, 1)],
  ])('with %s is thrown away', async (_, build) => {
    assets[GAME_FILE] = build();
    const u = make();
    await u.check();
    await u.get();
    expect(u.update?.step).toBe('failed');
    expect(existsSync(join(dir, 'game'))).toBe(false);
  });

  it('never leaves the hosts of GitHub', async () => {
    redirect = 'http://localhost:1/x';
    const u = make();
    await u.check();
    await u.get();
    expect(u.update).toMatchObject({ step: 'failed', error: 'GitHub did not answer. Check your connection and try again.' });
  });

  it('without a connection says so, and keeps what it knows', async () => {
    const u = make({ testServer: 'http://127.0.0.1:1' });
    await u.check();
    expect([u.update, u.reached]).toEqual([null, false]);
  });

  it('says when it can not be saved', async () => {
    writeFileSync(join(dir, 'game'), 'a file where the folder should be');
    const u = make();
    await u.check();
    await u.get();
    expect(u.update).toMatchObject({ step: 'failed', error: 'The update could not be saved. Try again.' });
  });

  it('for another shell needs the whole app: by hand on a Mac, with the installer on Windows', async () => {
    assets = { [GAME_FILE]: game('1.3.0', '46.1'), [INSTALLER_FILE]: Buffer.from('the installer') };
    const mac = make();
    await mac.check();
    expect(mac.update?.kind).toBe('page');
    const windows = make({ platform: 'win32' });
    await windows.check();
    expect(windows.update?.kind).toBe('installer');
    await windows.get();
    expect(windows.update?.step).toBe('ready');
    expect(readFileSync(windows.installer!, 'utf8')).toBe('the installer');
    lies[INSTALLER_FILE] = '0'.repeat(64);
    const fooled = make({ platform: 'win32' });
    await fooled.check();
    await fooled.get();
    expect([fooled.update?.step, fooled.installer]).toEqual(['failed', null]);
  });

  it('ignores releases with strange names', async () => {
    release.tag_name = 'v1.3.0/../../x';
    const u = make();
    await u.check();
    expect([u.update, asked]).toEqual([null, ['/releases/latest']]);
  });
});

describe('zip archives', () => {
  it('come out as they went in', async () => {
    const big = Buffer.from('rhythm '.repeat(5000));
    await unzip(zip(new Map([['a/b.txt', big], ['ü.txt', Buffer.alloc(0)]])), join(dir, 'out'));
    expect(readFileSync(join(dir, 'out/a/b.txt')).equals(big)).toBe(true);
    expect(readFileSync(join(dir, 'out/ü.txt')).length).toBe(0);
  });
  it('can not be larger inside than allowed', async () => {
    const bomb = zip(new Map([['a', Buffer.alloc(1e6)], ['b', Buffer.alloc(1e6)]]));
    const read = async (): Promise<void> => {
      for await (const _ of readZip(bomb, 1.5e6));
    };
    await expect(read()).rejects.toThrow('too big');
  });
  it('can not write outside their folder', async () => {
    await expect(unzip(zip(new Map([['../x', Buffer.from('x')]])), join(dir, 'out'))).rejects.toThrow('Unsafe path');
  });
});

it('shortens release notes to a few plain lines', () => {
  expect(plainNotes('Lots of new ways to play.\n\n**Play**\n- Mods: `Hidden`\n\n![x](y)<b>!</b>')).toBe('Lots of new ways to play.\nPlay\nMods: Hidden\n!');
  expect(plainNotes(`first\n${'x'.repeat(300)}`)).toBe('first');
  expect(plainNotes('y'.repeat(300))).toHaveLength(220);
  expect(plainNotes('')).toBe('');
});
