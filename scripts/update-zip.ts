/**
 * Packs the game without the app around it: release/Rhythm-Update.zip, which the app gets when the player clicks "Update".
 * Usage, after `npm run app:build`: node scripts/update-zip.ts
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ENTRY, MANIFEST, sha256, shellOf, type Manifest } from '../desktop/versions.ts';
import { zip } from './zip.ts';

const ROOT = resolve(import.meta.dirname, '..');
const read = (path: string): Buffer => readFileSync(join(ROOT, path));

/** The files of this build. `change` may replace some, for tests. */
export function makeUpdate(change: { version?: string; shell?: string; files?: Record<string, string> } = {}): Buffer {
  const { name, version, type } = JSON.parse(read('package.json').toString()) as Record<string, string>;
  const electron = (JSON.parse(read('node_modules/electron/package.json').toString()) as { version: string }).version;
  const files = new Map<string, Buffer>();
  const pages = readdirSync(join(ROOT, 'dist'), { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith('.'));
  for (const e of pages) {
    const path = join(e.parentPath, e.name).slice(ROOT.length + 1).replaceAll('\\', '/');
    files.set(path, read(path));
  }
  files.set(ENTRY, read(ENTRY));
  files.set('package.json', Buffer.from(JSON.stringify({ name, version: change.version ?? version, type, main: ENTRY })));
  for (const [path, text] of Object.entries(change.files ?? {})) files.set(path, Buffer.from(text));
  const manifest: Manifest = {
    version: change.version ?? version,
    shell: change.shell ?? shellOf(electron),
    files: Object.fromEntries([...files].sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, data]) => [path, sha256(data)])),
  };
  return zip(new Map([[MANIFEST, Buffer.from(JSON.stringify(manifest, null, 1))], ...files]));
}

if (process.argv[1] === import.meta.filename) {
  const { version } = JSON.parse(read('package.json').toString()) as { version: string };
  const tag = process.env.GITHUB_REF_NAME;
  if (tag?.startsWith('v') && tag !== `v${version}`) throw new Error(`The tag is ${tag}, but package.json has version ${version}.`);
  const archive = makeUpdate();
  mkdirSync(join(ROOT, 'release'), { recursive: true });
  writeFileSync(join(ROOT, 'release', 'Rhythm-Update.zip'), archive);
  console.log(`Rhythm-Update.zip ${version}, ${(archive.length / 1e6).toFixed(1)} MB`);
}
