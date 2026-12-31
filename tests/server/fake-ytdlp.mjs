#!/usr/bin/env node
// Stands in for yt-dlp. The first characters of the video id select the behaviour.
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const valueOf = (flag) => args[args.indexOf(flag) + 1];
const url = args.at(-1);
const id = new URL(url).searchParams.get('v');
const dir = valueOf('--paths');
const say = (line) => process.stdout.write(`${line}\n`);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const fail = (text) => {
  process.stderr.write(`WARNING: something harmless, not a bot\nERROR: [youtube] ${id}: ${text}\n`);
  process.exit(1);
};

if (process.env.FAKE_LOG) {
  appendFileSync(process.env.FAKE_LOG, `${JSON.stringify({ id, pid: process.pid, args })}\n`);
}

if (id.startsWith('private')) fail("Private video. Sign in if you've been granted access to this video");
const info = { id, title: 'Someone - A Song (Official Video)', duration: 90, live_status: 'not_live', channel: 'Someone' };
if (id.startsWith('live')) info.live_status = 'is_live';
if (id.startsWith('long')) info.duration = 4000;
say(`META ${JSON.stringify(info)}`);
await sleep(id.startsWith('slow') ? 60_000 : 60);
say('FORMAT m4a');
if (id.startsWith('huge')) process.exit(0);
for (const done of [250, 500, 1000]) {
  say(`PROGRESS ${done} 1000 NA`);
  await sleep(10);
}
writeFileSync(join(dir, 'audio.m4a'), Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256)));
