import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { MANIFEST, parseManifest, sha256, shellOf, Versions } from '../desktop/versions.ts';

const SHELL = shellOf('45.8.3');
let home: string;
const bundled = { version: '1.2.0', root: '/inside/the/app' };
const start = (app = bundled, shell = SHELL): Versions => new Versions(home, app, shell);

function put(version: string, shell = SHELL, damage = ''): void {
  const files = { 'package.json': '{}', 'dist/index.html': `page ${version}`, 'dist-app/main.js': `code ${version}` };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(home, version, path)), { recursive: true });
    writeFileSync(join(home, version, path), path === damage ? 'something else' : text);
  }
  const hashes = Object.fromEntries(Object.entries(files).map(([path, text]) => [path, sha256(Buffer.from(text))]));
  writeFileSync(join(home, version, MANIFEST), JSON.stringify({ version, shell, files: hashes }));
}
const folders = (): string[] => readdirSync(home, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();

beforeEach(() => void (home = mkdtempSync(join(tmpdir(), 'rhythm-v-'))));
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('which game is started', () => {
  it('the one in the app when there is no other, without writing anything', () => {
    const v = start();
    expect(v.game).toBe(bundled);
    v.healthy();
    expect(readdirSync(home)).toEqual([]);
  });

  it('the newest download, by number', () => {
    for (const version of ['1.3.0', '1.10.0', '1.9.0']) put(version);
    expect(start().game).toEqual({ version: '1.10.0', root: join(home, '1.10.0') });
  });

  it('the one in the app once that is newer, and the downloads go', () => {
    put('1.3.0');
    const v = start({ version: '1.3.0', root: '/new app' });
    expect(v.game.root).toBe('/new app');
    v.healthy();
    expect(folders()).toEqual([]);
  });

  it('never one that is damaged, incomplete or made for another shell', () => {
    put('1.5.0', SHELL, 'dist/index.html');
    put('1.6.0', '46.1');
    put('1.7.0');
    rmSync(join(home, '1.7.0', 'dist-app/main.js'));
    mkdirSync(join(home, 'tmp-abc'));
    put('1.3.0');
    expect(start().game.version).toBe('1.3.0');
  });

  it('falls back when a new one did not report a healthy start, and does not try it again', () => {
    put('1.3.0');
    start().healthy();
    put('1.4.0');
    expect(start().game.version).toBe('1.4.0'); // shows nothing and is closed
    const next = start();
    expect(next.game.version).toBe('1.3.0');
    expect(next.broken).toEqual(['1.4.0']);
    next.healthy();
    expect(folders()).toEqual(['1.3.0']);
    put('1.4.0');
    expect(start().game.version).toBe('1.3.0');
  });

  it('forgives a new one once that it was closed right away', () => {
    put('1.3.0');
    start().closed();
    const second = start();
    expect(second.game.version).toBe('1.3.0');
    second.closed();
    expect(start().game).toBe(bundled);
  });

  it('gives one that has worked before more chances', () => {
    put('1.3.0');
    start().healthy();
    for (let i = 0; i < 3; i++) expect(start().game.version).toBe('1.3.0');
    expect(start().game).toBe(bundled);
  });

  it('goes back at once when the code can not be loaded', () => {
    put('1.3.0');
    expect(start().refuse()).toBe(true);
    const next = start();
    expect(next.game).toBe(bundled);
    expect(next.refuse()).toBe(false);
  });

  it('survives a broken memory', () => {
    put('1.3.0');
    writeFileSync(join(home, 'state.json'), '{"version":7,"broken":["../x",3],"tries":"a"}');
    const v = start();
    expect(v.game.version).toBe('1.3.0');
    expect(v.broken).toEqual([]);
  });

  it('removes older games only after the new one works', () => {
    put('1.3.0');
    start().healthy();
    put('1.4.0');
    const v = start();
    expect(folders()).toEqual(['1.3.0', '1.4.0']);
    v.healthy();
    expect(folders()).toEqual(['1.4.0']);
    expect(existsSync(join(home, 'state.json'))).toBe(true);
    expect(JSON.parse(readFileSync(join(home, 'state.json'), 'utf8')).good).toBe(true);
  });
});

it('only takes plain file names in a manifest', () => {
  const make = (path: string): string => JSON.stringify({
    version: '1.3.0', shell: SHELL,
    files: Object.fromEntries(['package.json', 'dist/index.html', 'dist-app/main.js', path].map((p) => [p, 'a'.repeat(64)])),
  });
  expect(parseManifest(make('dist/assets/a-b_C.1.js'))).not.toBeNull();
  for (const bad of ['../x', 'dist/../../x', '/etc/x', 'C:/x', 'dist\\x', 'dist//x', 'dist/.x', 'x.', 'a/', '', 'dist/x y', 'a:b']) expect(parseManifest(make(bad)), bad).toBeNull();
  expect(parseManifest('{}')).toBeNull();
  expect(parseManifest('{"version":"1.3.0","shell":"45.1","files":{}}')).toBeNull();
});
