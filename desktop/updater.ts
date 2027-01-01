/**
 * Gets new versions of the game from this project's releases on GitHub.
 *
 * Who is trusted: whoever can publish a release in this repository, and nobody else. Everything comes over HTTPS from
 * GitHub's own hosts, its address is put together here instead of taken from an answer, and nothing is used unless its
 * sha256 is the one GitHub keeps for that file. The hashes inside the archive are for later: with them the launcher sees
 * that the files on the disk are whole. Only the app's own page can ask for an update (the key in main.ts).
 */
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { latestTag } from '../scripts/ytdlp.ts';
import { readZip } from '../scripts/unzip.ts';
import type { Update } from '../src/app/appinfo.ts';
import { REPO } from '../src/app/links.ts';
import { isNewer } from '../src/app/version.ts';
import { isVersion, MANIFEST, parseManifest, sha256 } from './versions.ts';

const MB = 1024 * 1024;
const MAX = { answer: 4 * MB, game: 40 * MB, unpacked: 120 * MB, installer: 600 * MB };
const ANSWER_MS = 20_000;
/** A download may take long, but not stand still. */
const STALL_MS = 30_000;
export const GAME_FILE = 'Rhythm-Update.zip';
export const INSTALLER_FILE = 'Rhythm-Windows.exe';

interface Asset {
  name: string;
  size: number;
  sha256: string;
}
interface Release {
  version: string;
  tag: string;
  notes: string;
  assets: Asset[];
}

export interface UpdaterOptions {
  version: string;
  shell: string;
  /** Downloaded games go here. */
  home: string;
  /** The installer goes here. */
  temp: string;
  broken: readonly string[];
  platform: string;
  /** Takes the place of GitHub in tests: only an address of this computer. */
  testServer?: string;
}

/** An error in words for the player. */
class Problem extends Error {}

export class Updater {
  update: Update | null = null;
  /** The newest version, when it has already failed here. */
  broken: string | null = null;
  reached = false;
  /** Of an update of the kind `installer` that is ready. */
  installer: string | null = null;
  private readonly options: UpdaterOptions;
  private readonly github: string;
  private readonly api: string;
  private release: Release | null = null;
  /** The downloaded and checked archive, until it is unpacked. */
  private files: Map<string, Buffer> | null = null;
  private checking: Promise<void> | null = null;
  private working = false;

  constructor(options: UpdaterOptions) {
    this.options = options;
    this.broken = options.broken.findLast((v) => isNewer(v, options.version)) ?? null;
    const test = /^http:\/\/127\.0\.0\.1:\d+$/.exec(options.testServer ?? '')?.[0];
    this.github = test ?? REPO;
    this.api = `${test ?? REPO.replace('github.com', 'api.github.com/repos')}/releases/latest`;
  }

  /** Looks for a newer version. The game is small, so it is fetched along with that: then an update takes a second. */
  check(): Promise<void> {
    return (this.checking ??= this.look().finally(() => (this.checking = null)));
  }

  private async look(): Promise<void> {
    if (this.working || this.update?.step === 'ready') return;
    const { version: current, platform, broken } = this.options;
    let release: Release;
    try {
      release = await this.latest();
      this.reached = true;
    } catch (error) {
      console.error('[update]', error);
      this.reached = false;
      return;
    }
    const { version, notes, assets } = release;
    this.broken = broken.includes(version) ? version : null;
    if (!isNewer(version, current) || this.broken) {
      this.update = null;
      return;
    }
    const known = this.release?.version === version && this.files;
    this.release = release;
    if (!known) this.files = null;
    const has = (name: string): boolean => assets.some((a) => a.name === name);
    let fits = has(GAME_FILE);
    if (fits && !this.files) {
      // A failure here shows when the player asks for the update.
      const files = await this.fetchGame().catch((error) => void console.error('[update]', error));
      if (files === 'other shell') fits = false;
      else this.files = files ?? null;
    }
    const kind = fits ? 'game' : platform === 'win32' && has(INSTALLER_FILE) ? 'installer' : 'page';
    if (this.working) return;
    this.update = { version, notes, kind, step: 'offered', progress: 0, error: null };
  }

  /** Gets the offered update and puts it in place. Afterwards it is `ready` or `failed`. */
  async get(): Promise<void> {
    const { update } = this;
    if (!update || this.working || update.kind === 'page' || update.step === 'ready') return;
    this.working = true;
    Object.assign(update, { step: 'getting', progress: 0, error: null });
    const onProgress = (ratio: number): void => void (update.progress = ratio);
    try {
      if (update.kind === 'installer') this.installer = await this.fetchInstaller(onProgress);
      else {
        const files = this.files ?? (await this.fetchGame(onProgress));
        if (files === 'other shell') {
          update.kind = this.options.platform === 'win32' ? 'installer' : 'page';
          throw new Problem('This one needs the whole app again.');
        }
        await this.install(update.version, files);
        this.files = null;
      }
      update.step = 'ready';
      update.progress = 1;
    } catch (error) {
      console.error('[update]', error);
      update.step = 'failed';
      update.error = inWords(error as Error);
    } finally {
      this.working = false;
    }
  }

  private async latest(): Promise<Release> {
    let text: string;
    try {
      text = (await this.download(this.api, MAX.answer)).toString('utf8');
    } catch (error) {
      // The API only answers so many questions from one network. The website at least has the number.
      if (this.github !== REPO) throw error;
      const tag = await latestTag(REPO);
      return { ...versionOf(tag), notes: '', assets: [] };
    }
    const raw = JSON.parse(text) as { tag_name?: unknown; body?: unknown; assets?: unknown };
    const assets = (Array.isArray(raw.assets) ? raw.assets : []).flatMap((a: { name?: unknown; size?: unknown; digest?: unknown }) => {
      const digest = /^sha256:([0-9a-f]{64})$/.exec(String(a?.digest))?.[1];
      return digest && typeof a.name === 'string' && typeof a.size === 'number' ? [{ name: a.name, size: a.size, sha256: digest }] : [];
    });
    return { ...versionOf(String(raw.tag_name)), notes: plainNotes(String(raw.body ?? '')), assets };
  }

  private asset(name: string): { asset: Asset; url: string } {
    const { release } = this;
    const asset = release?.assets.find((a) => a.name === name);
    if (!release || !asset) throw new Problem('This update is not complete yet. Try again later.');
    return { asset, url: `${this.github}/releases/download/${release.tag}/${name}` };
  }

  private async fetchGame(onProgress?: (ratio: number) => void): Promise<Map<string, Buffer> | 'other shell'> {
    const { asset, url } = this.asset(GAME_FILE);
    const archive = await this.download(url, Math.min(asset.size, MAX.game), onProgress);
    if (sha256(archive) !== asset.sha256) throw new Problem(DAMAGED);
    const files = new Map<string, Buffer>();
    for await (const { name, content } of readZip(archive, MAX.unpacked)) files.set(name, content);
    const manifest = parseManifest(files.get(MANIFEST)?.toString('utf8') ?? '');
    if (!manifest || manifest.version !== this.release?.version) throw new Problem(DAMAGED);
    if (manifest.shell !== this.options.shell) return 'other shell';
    // Exactly the files in the list, and their names are checked there.
    const whole = files.size === Object.keys(manifest.files).length + 1 && Object.entries(manifest.files).every(([path, hash]) => files.has(path) && sha256(files.get(path)!) === hash);
    if (!whole) throw new Problem(DAMAGED);
    return files;
  }

  /** In a folder of another name until it is complete. */
  private async install(version: string, files: ReadonlyMap<string, Buffer>): Promise<void> {
    const { home } = this.options;
    await mkdir(home, { recursive: true });
    const temp = await mkdtemp(join(home, 'tmp-'));
    try {
      for (const [path, content] of files) {
        await mkdir(dirname(join(temp, path)), { recursive: true });
        await writeFile(join(temp, path), content, { flush: true });
      }
      await rm(join(home, version), { recursive: true, force: true });
      await rename(temp, join(home, version));
    } catch (error) {
      await rm(temp, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  }

  private async fetchInstaller(onProgress: (ratio: number) => void): Promise<string> {
    const { asset, url } = this.asset(INSTALLER_FILE);
    const folder = await mkdtemp(join(this.options.temp, 'rhythm-'));
    try {
      const path = join(folder, INSTALLER_FILE);
      const hash = createHash('sha256');
      const file = createWriteStream(path);
      await this.stream(url, Math.min(asset.size, MAX.installer), onProgress, async (chunk) => {
        hash.update(chunk);
        await new Promise<void>((done, fail) => file.write(chunk, (error) => (error ? fail(error) : done())));
      }).finally(() => new Promise((done) => file.end(done)));
      if (hash.digest('hex') !== asset.sha256) throw new Problem(DAMAGED);
      return path;
    } catch (error) {
      await rm(folder, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  }

  private async download(url: string, max: number, onProgress?: (ratio: number) => void): Promise<Buffer> {
    const chunks: Uint8Array[] = [];
    await this.stream(url, max, onProgress, (chunk) => void chunks.push(chunk));
    return Buffer.concat(chunks);
  }

  /** `max` is also what counts as the whole for the progress. */
  private async stream(url: string, max: number, onProgress: ((ratio: number) => void) | undefined, take: (chunk: Uint8Array) => void | Promise<void>): Promise<void> {
    const stop = new AbortController();
    let timer = setTimeout(() => stop.abort(), ANSWER_MS);
    try {
      const response = await this.open(url, stop.signal);
      let size = 0;
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        clearTimeout(timer);
        timer = setTimeout(() => stop.abort(), STALL_MS);
        size += chunk.length;
        if (size > max) throw new Problem(DAMAGED);
        await take(chunk);
        onProgress?.(size / max);
      }
    } finally {
      clearTimeout(timer);
      stop.abort();
    }
  }

  /** Follows GitHub from its website to its file servers, and nobody anywhere else. */
  private async open(url: string, signal: AbortSignal): Promise<Response> {
    for (let hop = 0; hop < 5; hop++) {
      if (!this.trusted(url)) throw new Error(`Not an address of GitHub: ${url}`);
      const response = await fetch(url, { redirect: 'manual', signal });
      const next = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
      if (!next) {
        if (!response.ok || !response.body) throw new Error(`${url} answered ${response.status}`);
        return response;
      }
      await response.body?.cancel();
      url = new URL(next, url).href;
    }
    throw new Error('Too many redirects');
  }

  private trusted(url: string): boolean {
    const { protocol, hostname, origin } = new URL(url);
    if (this.github !== REPO) return origin === this.github;
    return protocol === 'https:' && (hostname === 'github.com' || hostname === 'api.github.com' || hostname.endsWith('.githubusercontent.com'));
  }
}

const DAMAGED = 'The download was damaged, so it was thrown away. Try again.';

function versionOf(tag: string): { tag: string; version: string } {
  const version = tag.replace(/^v/, '');
  if (!isVersion(version)) throw new Error(`Not a version: ${tag.slice(0, 40)}`);
  return { tag, version };
}

function inWords(error: Error & { code?: unknown }): string {
  if (error instanceof Problem) return error.message;
  if (error.code === 'ENOSPC' || error.code === 'EDQUOT') return 'There is not enough space on this computer for the update.';
  if (typeof error.code === 'string') return 'The update could not be saved. Try again.';
  return 'GitHub did not answer. Check your connection and try again.';
}

/** The first lines of the release notes, without Markdown. */
export function plainNotes(markdown: string, max = 220): string {
  const lines = markdown
    .replace(/<[^>]*>|!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:#+|[-*+>]|\d+\.)\s+/, '').replace(/[*_`]{1,3}(\S(?:.*?\S)?)[*_`]{1,3}/g, '$1').trim())
    .filter(Boolean);
  let text = '';
  for (const line of lines) {
    const next = text ? `${text}\n${line}` : line;
    if (next.length > max) return text || `${line.slice(0, max - 1).trimEnd()}…`;
    text = next;
  }
  return text;
}
