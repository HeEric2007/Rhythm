/** Puts the official yt-dlp archive for this system into build/ytdlp/, from where the desktop app takes it. */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { assetName, downloadYtdlp, latestTag, YTDLP_REPO } from './ytdlp.ts';

const out = resolve(import.meta.dirname, '..', 'build', 'ytdlp');
const tag = await latestTag(YTDLP_REPO);
// Windows on ARM runs the x64 app, and so the x64 yt-dlp.
const archive = await downloadYtdlp(tag, assetName(process.platform, process.platform === 'win32' ? 'x64' : process.arch));
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await writeFile(join(out, 'yt-dlp.zip'), archive);
await writeFile(join(out, 'version.txt'), tag);
console.log(`yt-dlp ${tag}, ${(archive.length / 1e6).toFixed(1)} MB`);
