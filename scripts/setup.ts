/** Installs the official yt-dlp build into bin/yt-dlp/. Usage: npm run setup [-- --force] */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { unzip } from './unzip.ts';

const RELEASES = 'https://github.com/yt-dlp/yt-dlp/releases';
const BIN = resolve(import.meta.dirname, '..', 'bin');
const EXE = process.platform === 'win32' ? '.exe' : '';
const HOME = join(BIN, 'yt-dlp');
const PROGRAM = join(HOME, `yt-dlp${EXE}`);

/**
 * The unpacked builds, not the single-file ones: those unpack themselves on every start, which
 * took 8.7 s against 0.25 s on macOS.
 */
function assetName(): string {
  const { platform, arch } = process;
  const report = process.report.getReport() as { header?: { glibcVersionRuntime?: string } };
  const libc = platform === 'linux' && !report.header?.glibcVersionRuntime ? 'musllinux' : 'linux';
  const names: Record<string, string> = {
    'darwin-arm64': 'yt-dlp_macos.zip',
    'darwin-x64': 'yt-dlp_macos.zip',
    'linux-x64': `yt-dlp_${libc}.zip`,
    'linux-arm64': `yt-dlp_${libc}_aarch64.zip`,
    'linux-arm': 'yt-dlp_linux_armv7l.zip',
    'win32-x64': 'yt-dlp_win.zip',
    'win32-arm64': 'yt-dlp_win_arm64.zip',
    'win32-ia32': 'yt-dlp_win_x86.zip',
  };
  const name = names[`${platform}-${arch}`];
  if (!name) {
    throw new Error(`There is no official yt-dlp build for ${platform} ${arch}. Install yt-dlp yourself and set YTDLP_PATH.`);
  }
  return name;
}

async function version(): Promise<string> {
  // The first start is slow on macOS, which checks every new file.
  const { stdout } = await promisify(execFile)(PROGRAM, ['--ignore-config', '--version'], { timeout: 120_000 });
  return stdout.trim();
}

async function download(url: string): Promise<Buffer> {
  const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function main(): Promise<void> {
  if (existsSync(PROGRAM) && !process.argv.includes('--force')) {
    console.log(`yt-dlp ${await version()} is already installed. Update it with: npm run setup -- --force`);
    return;
  }

  const asset = assetName();
  // Resolved first, so that the archive and the checksums belong to the same release.
  const latest = await fetch(`${RELEASES}/latest`, { redirect: 'manual', signal: AbortSignal.timeout(30_000) });
  const tag = /\/tag\/([\w.-]+)$/.exec(latest.headers.get('location') ?? '')?.[1];
  if (!tag) throw new Error('Could not find the latest yt-dlp release.');

  console.log(`Downloading yt-dlp ${tag} (${asset}) ...`);
  const [archive, sums] = await Promise.all([
    download(`${RELEASES}/download/${tag}/${asset}`),
    download(`${RELEASES}/download/${tag}/SHA2-256SUMS`),
  ]);
  const expected = sums
    .toString('utf8')
    .split('\n')
    .map((line) => line.trim().split(/\s+\*?/))
    .find(([, name]) => name === asset)?.[0];
  const actual = createHash('sha256').update(archive).digest('hex');
  if (!expected || expected !== actual) throw new Error(`Checksum mismatch for ${asset}. Nothing was installed.`);
  console.log(`Checksum OK (${actual})`);

  await mkdir(BIN, { recursive: true });
  const temp = await mkdtemp(join(BIN, 'tmp-'));
  try {
    const unpacked = join(temp, 'yt-dlp');
    await unzip(archive, unpacked);
    const program = (await readdir(unpacked)).find((name) => /^yt-dlp[^/]*$/.test(name));
    if (!program) throw new Error('The archive does not contain yt-dlp.');
    await rename(join(unpacked, program), join(unpacked, `yt-dlp${EXE}`));
    await chmod(join(unpacked, `yt-dlp${EXE}`), 0o755);
    await rm(HOME, { recursive: true, force: true });
    await rename(unpacked, HOME);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
  console.log(`Installed yt-dlp ${await version()} in ${HOME}`);
}

main().catch((error: Error) => {
  console.error(`Setup failed: ${error.message}`);
  process.exitCode = 1;
});
