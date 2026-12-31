import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { createApi } from './api.ts';
import { createStatic, setSecurityHeaders } from './static.ts';
import { PROJECT_ROOT, findYtdlp } from './youtube.ts';

const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || undefined;
const dist = join(PROJECT_ROOT, 'dist');

const api = createApi();
const serveStatic = createStatic(dist);

const server = createServer((req, res) => {
  setSecurityHeaders(res);
  api.handler(req, res, () => {
    serveStatic(req, res).catch((error) => {
      console.error('[static]', error);
      if (res.headersSent) res.destroy();
      else res.writeHead(500).end();
    });
  });
});

server.on('error', (error) => {
  console.error(error.message);
  process.exit(1);
});

server.listen(port, host, () => {
  console.log(`Rhythm is running at http://${host ?? 'localhost'}:${port}`);
  if (!existsSync(join(dist, 'index.html'))) console.warn('dist/ is missing: run "npm run build" first.');
  if (!findYtdlp()) console.warn('YouTube links are off: run "npm run setup" to install yt-dlp.');
});

let stopping = false;
async function shutdown(): Promise<void> {
  if (stopping) process.exit(1);
  stopping = true;
  // Open audio downloads get a few seconds to finish.
  setTimeout(() => process.exit(0), 5000).unref();
  const drained = new Promise((done) => server.close(done));
  // Waits for the child processes to die and their temporary files to be deleted.
  await api.close();
  server.closeIdleConnections();
  await drained;
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
