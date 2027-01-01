import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { readdir, stat, writeFile } from 'node:fs/promises';
import { delimiter, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import type { TrackErrorCode } from '../src/types.ts';
import { cleanTitle } from '../src/store/title.ts';
import { isVideoId } from '../src/store/youtube.ts';

export { isVideoId, parseVideoId } from '../src/store/youtube.ts';

export const PROJECT_ROOT = resolve(import.meta.dirname, '..');

const EXE = process.platform === 'win32' ? '.exe' : '';
/** Total time for one track, and the longest silence tolerated from yt-dlp. */
const TOTAL_TIMEOUT_MS = 5 * 60_000;
const STALL_TIMEOUT_MS = 60_000;
/** Generous for stereo AAC (about 16 KB/s); stops a mislabelled file from filling the disk. */
const MAX_BYTES_PER_SECOND = 64 * 1024;
const MIN_SIZE_LIMIT = 32 * 1024 * 1024;

export class FetchError extends Error {
  readonly code: TrackErrorCode;
  constructor(code: TrackErrorCode, message: string) {
    super(message);
    this.name = 'FetchError';
    this.code = code;
  }
}

export interface FetchProgress {
  phase: 'lookup' | 'download';
  ratio: number;
}

export interface FetchedTrack {
  title: string;
  artist: string;
  durationMs: number;
  audioPath: string;
  artPath: string | null;
}

export interface FetchOptions {
  /** An existing empty directory for this download only; the caller deletes it. */
  dir: string;
  ytdlp: string;
  /** yt-dlp keeps its player cache here, so nothing is written to the home folder. */
  ytdlpCacheDir: string;
  maxDurationS: number;
  signal: AbortSignal;
  onProgress: (progress: FetchProgress) => void;
  fetchArt?: (id: string, dir: string, signal: AbortSignal) => Promise<string | null>;
}

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function onPath(name: string): string | null {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (dir && isExecutable(join(dir, name + EXE))) return join(dir, name + EXE);
  }
  return null;
}

/** YTDLP_PATH, then what `npm run setup` installed, then PATH. */
export function findYtdlp(root = PROJECT_ROOT): string | null {
  const configured = process.env.YTDLP_PATH;
  if (configured) return isExecutable(configured) ? resolve(configured) : null;
  const local = [join(root, 'bin', 'yt-dlp', `yt-dlp${EXE}`), join(root, 'bin', `yt-dlp${EXE}`)];
  return local.find(isExecutable) ?? onPath('yt-dlp');
}

export const NOT_CONFIGURED_MESSAGE =
  'YouTube links are not set up on this server yet. Run "npm run setup", or play a file from your device.';

/** Inside the desktop app this server belongs to the player. */
const DESKTOP = 'electron' in process.versions;

const MESSAGES = {
  live: "Live streams and premieres can't be turned into a stage. Try a finished video.",
  bot: 'YouTube wants proof that this is not a bot. Try again later, or play a file from your device.',
  rate: 'YouTube is limiting requests right now. Try again in a few minutes.',
  network: DESKTOP ? "YouTube can't be reached. Check your internet connection and try again." : "The server can't reach YouTube right now. Try again in a moment.",
  outdated: DESKTOP
    ? 'YouTube changed something. Rhythm updates its downloader when it starts, so close it, open it again and retry in a minute.'
    : 'YouTube changed something and the downloader needs an update. Run "npm run setup -- --force".',
  unknown: "The song couldn't be downloaded. Try again, or pick another video.",
};

/** Order matters: YouTube reuses phrases such as "Sign in" and "not available". */
const STDERR_RULES: [RegExp, TrackErrorCode, string][] = [
  [/confirm you.{0,3}re not a bot/i, 'blocked', MESSAGES.bot],
  [/HTTP Error 429|too many requests|rate.?limited|try again later/i, 'blocked', MESSAGES.rate],
  [/private video|video is private/i, 'unavailable', 'This video is private.'],
  [
    /confirm your age|age.?restricted|inappropriate for some users/i,
    'unavailable',
    'This video is age-restricted, so it needs a signed-in viewer. Try another upload of the song.',
  ],
  [/members.?only|join this channel/i, 'unavailable', 'This video is for channel members only.'],
  [/requires payment|\brent(al)?\b|purchase|premium members/i, 'unavailable', 'This video has to be paid for.'],
  [
    /(in|from) your (country|location|region)|geo.?restrict|blocked it (in|on)/i,
    'unavailable',
    DESKTOP ? "This video isn't available in your country. Try another upload of the song." : "This video isn't available in the server's country. Try another upload of the song.",
  ],
  [/DRM/, 'unavailable', "This video is copy-protected and can't be loaded."],
  [
    /removed|terminated|deleted|no longer available|does not exist/i,
    'unavailable',
    'This video has been removed from YouTube.',
  ],
  [/live stream recording is not available/i, 'unavailable', "This live stream has ended and wasn't kept."],
  [/live event will begin|premieres in|premiere will begin|offline|is live\b/i, 'live', MESSAGES.live],
  [/video (is )?(unavailable|not available)|content isn.t available/i, 'unavailable', "This video isn't available."],
  [/HTTP Error 403/i, 'blocked', 'YouTube refused the download. Try again in a few minutes.'],
  [/ffmpeg not found|ffmpeg is not installed/i, 'not_configured', 'This song needs ffmpeg on the server.'],
  [
    /timed? ?out|getaddrinfo|name resolution|name or service|nodename nor servname|connection (refused|reset|aborted)|network is unreachable|unable to connect|SSL|remote end closed|HTTP Error 5\d\d/i,
    'failed',
    MESSAGES.network,
  ],
  [
    /requested format is not available|only images are available|unable to extract|signature extraction failed|nsig|no video formats found|no such option/i,
    'failed',
    MESSAGES.outdated,
  ],
];

/** Turns yt-dlp's stderr into something a player can act on. */
export function mapYtdlpError(stderr: string): FetchError {
  const errors = stderr.split('\n').filter((line) => /error/i.test(line) && !/^\s*WARNING/i.test(line));
  const text = errors.join('\n') || stderr;
  for (const [pattern, code, message] of STDERR_RULES) {
    if (pattern.test(text)) return new FetchError(code, message);
  }
  return new FetchError('failed', MESSAGES.unknown);
}

export function minutes(seconds: number): string {
  const m = Math.round((seconds / 60) * 10) / 10;
  return `${m} minute${m === 1 ? '' : 's'}`;
}

interface VideoInfo {
  id?: string;
  title?: string;
  duration?: number;
  live_status?: string;
  artist?: string;
  artists?: string[];
  track?: string;
  uploader?: string;
  channel?: string;
}

const INFO_FIELDS = 'id,title,duration,live_status,artist,artists,track,uploader,channel';

export function describe(info: VideoInfo): { title: string; artist: string } {
  const channel = (info.channel || info.uploader || '').replace(/ - Topic$/, '');
  const artist = info.artists?.join(', ') || info.artist || channel;
  if (info.track) return { title: info.track, artist };
  let title = cleanTitle(info.title || 'Untitled');
  // "Artist - Song" would repeat the artist line.
  const prefix = `${artist} - `.toLowerCase();
  if (artist && title.toLowerCase().startsWith(prefix) && title.length > prefix.length) {
    title = title.slice(prefix.length).trim();
  }
  return { title, artist };
}

/** The process group is killed because the yt-dlp binary may start children (ffmpeg, node). */
function killTree(child: ChildProcess, signal: NodeJS.Signals): void {
  if (!child.pid) return;
  try {
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-child.pid, signal);
  } catch {
    // Already gone.
  }
}

interface RunOptions {
  signal: AbortSignal;
  stallMs: number;
  onLine?: (line: string) => void;
}

/** Runs a program without a shell. Resolves on exit; rejects when aborted or stalled, after the exit. */
function run(file: string, args: string[], { signal, stallMs, onLine }: RunOptions) {
  return new Promise<{ code: number | null; stderr: string }>((resolvePromise, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const child = spawn(file, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
      // yt-dlp runs YouTube's player code with Node, which the desktop app has inside its own program.
      env: { ...process.env, PYTHONUTF8: '1', ...(DESKTOP && { ELECTRON_RUN_AS_NODE: '1' }) },
    });

    let failure: unknown;
    let stderr = '';
    let killTimer: NodeJS.Timeout | undefined;
    let stallTimer: NodeJS.Timeout | undefined;

    const stop = (reason: unknown) => {
      if (failure) return;
      failure = reason;
      killTree(child, 'SIGTERM');
      killTimer = setTimeout(() => killTree(child, 'SIGKILL'), 2000);
    };
    const alive = () => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(() => stop(new FetchError('failed', MESSAGES.network)), stallMs);
    };
    const onAbort = () => stop(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    alive();

    createInterface({ input: child.stdout }).on('line', (line) => {
      alive();
      if (failure) return;
      try {
        onLine?.(line);
      } catch (error) {
        stop(error);
      }
    });
    child.stderr.setEncoding('utf8').on('data', (text: string) => {
      alive();
      stderr = (stderr + text).slice(-16_384);
    });

    const settle = (action: () => void) => {
      clearTimeout(killTimer);
      clearTimeout(stallTimer);
      signal.removeEventListener('abort', onAbort);
      action();
    };
    child.on('error', (error) => settle(() => reject(error)));
    child.on('close', (code) => settle(() => (failure ? reject(failure) : resolvePromise({ code, stderr }))));
  });
}

/** Looks up and downloads one track. One yt-dlp run does both, as every start costs time. */
export async function fetchTrack(id: string, options: FetchOptions): Promise<FetchedTrack> {
  if (!isVideoId(id)) throw new FetchError('bad_link', "That doesn't look like a YouTube link.");
  const { dir, maxDurationS, onProgress } = options;
  const signal = AbortSignal.any([options.signal, AbortSignal.timeout(TOTAL_TIMEOUT_MS)]);
  const maxBytes = Math.max(MIN_SIZE_LIMIT, maxDurationS * MAX_BYTES_PER_SECOND);

  let info: VideoInfo | null = null;
  let art: Promise<string | null> = Promise.resolve(null);
  let ext = '';

  const onLine = (line: string) => {
    if (line.startsWith('META ')) {
      info = JSON.parse(line.slice(5)) as VideoInfo;
      if (info.live_status && /^(is_live|is_upcoming|post_live)$/.test(info.live_status)) {
        throw new FetchError('live', MESSAGES.live);
      }
      if (info.duration && info.duration > maxDurationS) {
        throw new FetchError(
          'too_long',
          `This video is ${minutes(info.duration)} long. The limit is ${minutes(maxDurationS)}.`,
        );
      }
      onProgress({ phase: 'lookup', ratio: 1 });
      art = (options.fetchArt ?? fetchArt)(id, dir, signal).catch(() => null);
    } else if (line.startsWith('FORMAT ')) {
      ext = line.slice(7).trim();
      onProgress({ phase: 'download', ratio: 0 });
    } else if (line.startsWith('PROGRESS ')) {
      const [done, total, estimate] = line.slice(9).split(' ').map(Number);
      if (done > maxBytes) throw tooBig(maxDurationS);
      const size = total || estimate;
      if (size > 0) onProgress({ phase: 'download', ratio: Math.min(1, done / size) });
    }
  };

  const args = [
    '--ignore-config',
    '--no-playlist',
    '--no-js-runtimes',
    '--js-runtimes', `node:${process.execPath}`,
    '--cache-dir', options.ytdlpCacheDir,
    '--socket-timeout', '15',
    '--retries', '3',
    '--color', 'never',
    '--newline',
    '--progress',
    '--progress-delta', '0.1',
    '--progress-template',
    'download:PROGRESS %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s',
    // Printed before the filter runs, so that a rejected video can still be explained.
    '--print', `pre_process:META %(.{${INFO_FIELDS}})j`,
    '--print', 'before_dl:FORMAT %(ext)s',
    '--match-filters', `!is_live & duration <=? ${maxDurationS}`,
    '--max-filesize', String(maxBytes),
    // Stereo first: 5.1 tracks are three times the size and get mixed down anyway.
    '--format', 'bestaudio[ext=m4a][audio_channels<=?2]/bestaudio[ext=m4a]/bestaudio',
    '--paths', dir,
    '--output', 'audio.%(ext)s',
    '--', `https://www.youtube.com/watch?v=${id}`,
  ];

  try {
    const { code, stderr } = await run(options.ytdlp, args, { signal, stallMs: STALL_TIMEOUT_MS, onLine });
    if (code !== 0) throw mapYtdlpError(stderr);
    const file = (await readdir(dir)).find((name) => /^audio\.\w+$/.test(name) && !name.endsWith('.part'));
    if (!info || !file) {
      // Exit code 0 without a file: skipped by --max-filesize.
      throw ext ? tooBig(maxDurationS) : new FetchError('failed', MESSAGES.unknown);
    }
    let audioPath = join(dir, file);
    if (!file.endsWith('.m4a')) audioPath = await transcode(audioPath, join(dir, 'converted.m4a'), signal);
    if ((await stat(audioPath)).size === 0) throw new FetchError('failed', MESSAGES.unknown);

    const { duration } = info as VideoInfo;
    return { ...describe(info), durationMs: Math.round((duration ?? 0) * 1000), audioPath, artPath: await art };
  } catch (error) {
    options.signal.throwIfAborted();
    if (error instanceof FetchError) throw error;
    if (signal.aborted) throw new FetchError('failed', 'The download took too long. Try again.');
    if (['ENOENT', 'EACCES', 'ENOEXEC'].includes((error as NodeJS.ErrnoException).code ?? '')) {
      throw new FetchError('not_configured', NOT_CONFIGURED_MESSAGE);
    }
    throw error;
  }
}

const tooBig = (maxDurationS: number) =>
  new FetchError('too_long', `This video's audio is too large. Try one under ${minutes(maxDurationS)}.`);

/** Safari can't be relied on to decode Opus/WebM, so everything ends up as AAC where that is possible. */
async function transcode(input: string, output: string, signal: AbortSignal): Promise<string> {
  const ffmpeg = onPath('ffmpeg');
  // The app's own browser can play every format YouTube has.
  if (!ffmpeg && DESKTOP) return input;
  if (!ffmpeg) {
    throw new FetchError('not_configured', 'This video has no AAC audio, and converting it needs ffmpeg on the server.');
  }
  const args = ['-v', 'error', '-nostdin', '-y', '-i', input, '-vn', '-ac', '2', '-c:a', 'aac', '-b:a', '192k', output];
  const { code } = await run(ffmpeg, args, { signal, stallMs: 2 * STALL_TIMEOUT_MS });
  if (code !== 0) throw new FetchError('failed', "This video's audio couldn't be converted.");
  return output;
}

/** 16:9 sizes only; the others have black bars baked in. */
async function fetchArt(id: string, dir: string, signal: AbortSignal): Promise<string | null> {
  const limit = AbortSignal.any([signal, AbortSignal.timeout(6000)]);
  for (const name of ['maxresdefault', 'hq720', 'mqdefault']) {
    const response = await fetch(`https://i.ytimg.com/vi/${id}/${name}.jpg`, { signal: limit });
    if (!response.ok || response.headers.get('content-type') !== 'image/jpeg') {
      await response.body?.cancel();
      continue;
    }
    const path = join(dir, 'art.jpg');
    await writeFile(path, Buffer.from(await response.arrayBuffer()));
    return path;
  }
  return null;
}
