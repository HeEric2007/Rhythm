/** Installs the official yt-dlp build into bin/yt-dlp/. Usage: npm run setup [-- --force] */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { assetName, downloadYtdlp, latestTag, programIn, unpackYtdlp, YTDLP_REPO, ytdlpVersion } from './ytdlp.ts';

const HOME = resolve(import.meta.dirname, '..', 'bin', 'yt-dlp');

async function main(): Promise<void> {
  if (existsSync(programIn(HOME)) && !process.argv.includes('--force')) {
    console.log(`yt-dlp ${await ytdlpVersion(HOME)} is already installed. Update it with: npm run setup -- --force`);
    return;
  }
  const asset = assetName();
  const tag = await latestTag(YTDLP_REPO);
  console.log(`Downloading yt-dlp ${tag} (${asset}) ...`);
  await unpackYtdlp(await downloadYtdlp(tag, asset), HOME);
  console.log(`Installed yt-dlp ${await ytdlpVersion(HOME)} in ${HOME}`);
}

main().catch((error: Error) => {
  console.error(`Setup failed: ${error.message}`);
  process.exitCode = 1;
});
