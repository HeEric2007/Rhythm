import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { assetName, downloadYtdlp, latestTag, programIn, unpackYtdlp, YTDLP_REPO, ytdlpVersion } from '../scripts/ytdlp.ts';

/**
 * yt-dlp for the app. It comes inside the app as an archive, is unpacked on the first start, and
 * is replaced whenever a newer release exists, because YouTube changes more often than this game.
 * Every version has its own folder: Windows cannot replace a program that is running.
 */
export class Downloader {
  /** Release tags are dates, so the newest is the largest. */
  version: string | null = null;
  private readonly home: string;
  private readonly bundled: string;
  private updating: Promise<void> | null = null;

  constructor(home: string, bundled: string) {
    this.home = home;
    this.bundled = bundled;
  }

  /** Afterwards the server finds a working yt-dlp. */
  async prepare(): Promise<void> {
    await mkdir(this.home, { recursive: true });
    const folders = await readdir(this.home);
    const installed = folders.filter((tag) => /^\d{4}\./.test(tag) && existsSync(programIn(join(this.home, tag)))).sort();
    const shipped = (await readFile(join(this.bundled, 'version.txt'), 'utf8')).trim();
    const newest = installed.at(-1);
    if (newest) this.use(newest);
    if (!newest || newest < shipped) {
      try {
        await unpackYtdlp(await readFile(join(this.bundled, 'yt-dlp.zip')), join(this.home, shipped));
        this.use(shipped);
      } catch (error) {
        if (!newest) throw error; // an older one is better than none
      }
    }
    for (const old of folders) {
      if (old !== this.version) await rm(join(this.home, old), { recursive: true, force: true }).catch(() => {});
    }
  }

  /** macOS checks a new program on its first run, which takes seconds. Better now than with the first song. */
  async warmUp(): Promise<void> {
    if (this.version) await ytdlpVersion(join(this.home, this.version));
  }

  update(): Promise<void> {
    return (this.updating ??= this.fetchNewer().finally(() => (this.updating = null)));
  }

  private async fetchNewer(): Promise<void> {
    const tag = await latestTag(YTDLP_REPO);
    if (this.version && tag <= this.version) return;
    const home = join(this.home, tag);
    await unpackYtdlp(await downloadYtdlp(tag, assetName()), home);
    await ytdlpVersion(home); // throws if it does not run, and the old one stays in use
    this.use(tag);
  }

  private use(tag: string): void {
    this.version = tag;
    process.env.YTDLP_PATH = programIn(join(this.home, tag));
  }
}
