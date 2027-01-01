/** Gets the official yt-dlp builds, for `npm run setup` and for the desktop app. */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { unzip } from './unzip.ts';

export const YTDLP_REPO = 'https://github.com/yt-dlp/yt-dlp';
const EXE = process.platform === 'win32' ? '.exe' : '';

export const programIn = (home: string): string => join(home, `yt-dlp${EXE}`);

/**
 * The unpacked builds, not the single-file ones: those unpack themselves on every start, which
 * took 8.7 s against 0.25 s on macOS.
 */
export function assetName(platform: string = process.platform, arch: string = process.arch): string {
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
  if (!name) throw new Error(`There is no official yt-dlp build for ${platform} ${arch}. Install yt-dlp yourself and set YTDLP_PATH.`);
  return name;
}

/** The newest release of a GitHub repository. Follows the web link, which has no rate limit. */
export async function latestTag(repo: string): Promise<string> {
  const latest = await fetch(`${repo}/releases/latest`, { redirect: 'manual', signal: AbortSignal.timeout(30_000) });
  const tag = /\/tag\/([\w.-]+)$/.exec(latest.headers.get('location') ?? '')?.[1];
  if (!tag) throw new Error(`Could not find the latest release of ${repo}.`);
  return tag;
}

async function download(url: string): Promise<Buffer> {
  const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

/** Downloads an archive and checks it against the checksums of the same release. */
export async function downloadYtdlp(tag: string, asset: string): Promise<Buffer> {
  const [archive, sums] = await Promise.all([
    download(`${YTDLP_REPO}/releases/download/${tag}/${asset}`),
    download(`${YTDLP_REPO}/releases/download/${tag}/SHA2-256SUMS`),
  ]);
  const expected = sums
    .toString('utf8')
    .split('\n')
    .map((line) => line.trim().split(/\s+\*?/))
    .find(([, name]) => name === asset)?.[0];
  const actual = createHash('sha256').update(archive).digest('hex');
  if (!expected || expected !== actual) throw new Error(`Checksum mismatch for ${asset}. Nothing was installed.`);
  return archive;
}

/** Unpacks next to `home` first, so that a half-written installation never looks finished. */
export async function unpackYtdlp(archive: Buffer, home: string): Promise<void> {
  await mkdir(dirname(home), { recursive: true });
  const temp = await mkdtemp(join(dirname(home), 'tmp-'));
  try {
    const unpacked = join(temp, 'yt-dlp');
    await unzip(archive, unpacked);
    const program = (await readdir(unpacked)).find((name) => /^yt-dlp[^/]*$/.test(name));
    if (!program) throw new Error('The archive does not contain yt-dlp.');
    await rename(join(unpacked, program), programIn(unpacked));
    await chmod(programIn(unpacked), 0o755);
    await rm(home, { recursive: true, force: true });
    await rename(unpacked, home);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

export async function ytdlpVersion(home: string): Promise<string> {
  // The first start is slow on macOS, which checks every new file.
  const { stdout } = await promisify(execFile)(programIn(home), ['--ignore-config', '--version'], { timeout: 120_000, windowsHide: true });
  return stdout.trim();
}
