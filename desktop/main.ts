/** The desktop app: the game's own server and its page, in one window. */
import { app, BrowserWindow, dialog, Menu, session, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { latestTag } from '../scripts/ytdlp.ts';
import { createApi } from '../server/api.ts';
import { createStatic, setSecurityHeaders } from '../server/static.ts';
import { REPO } from '../src/app/links.ts';
import { Downloader } from './downloader.ts';
import { isNewer } from './version.ts';

/** Songs and scores belong to the address of the page, so the port has to stay the same. */
const PORT = Number(process.env.RHYTHM_PORT) || 47630;
const UPDATE_EVERY_MS = 3 * 3600_000;

// A folder and a port of their own for tests, which must not touch the player's songs.
if (process.env.RHYTHM_DATA) app.setPath('userData', process.env.RHYTHM_DATA);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const root = app.getAppPath();
const data = app.getPath('userData');
const bundled = app.isPackaged ? join(process.resourcesPath, 'ytdlp') : join(root, 'build', 'ytdlp');
const downloader = new Downloader(join(data, 'yt-dlp'), bundled);
/** Only this window may use the server, not every page in the player's browser. */
const key = randomUUID();
let window: BrowserWindow | null = null;
let newVersion: string | null = null;

/** Unpacking is work for the whole disk, so the page comes first. */
const opened = new Promise<void>((done) => app.once('browser-window-created', (_, { webContents }) => webContents.once('did-stop-loading', () => done())));
const ready = opened.then(() => downloader.prepare()).catch((error) => console.error('[yt-dlp]', error));
const api = createApi({ cacheDir: join(data, 'tracks'), rateLimit: Infinity });
const serveStatic = createStatic(join(root, 'dist'));

const server = createServer((req, res) => {
  setSecurityHeaders(res);
  // Packing files for a way of a few millimeters only costs time.
  delete req.headers['accept-encoding'];
  if (req.headers['x-rhythm-key'] !== key) {
    res.writeHead(403).end();
    return;
  }
  if (req.url === '/api/app') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ version: app.getVersion(), update: newVersion, ytdlp: downloader.version }));
    return;
  }
  const handle = (): void =>
    api.handler(req, res, () => {
      serveStatic(req, res).catch((error) => {
        console.error('[static]', error);
        res.destroy();
      });
    });
  // Only links need yt-dlp, which has to be unpacked on the first start. The game itself does not wait for it.
  if (/^\/api\/(tracks|health)\b/.test(req.url ?? '')) void ready.then(handle);
  else handle();
});

function listen(port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve((server.address() as AddressInfo).port);
    });
  });
}

async function checkForUpdates(): Promise<void> {
  await Promise.allSettled([
    downloader.update(),
    latestTag(REPO).then((tag) => (newVersion = isNewer(tag, app.getVersion()) ? tag.replace(/^v/, '') : null)),
  ]);
}

function openWindow(origin: string): void {
  window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 420,
    minHeight: 480,
    title: 'Rhythm',
    // The color of the start screen, so the window can open before the page is there.
    backgroundColor: '#0d1220',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false },
  });
  window.on('closed', () => (window = null));
  const { webContents } = window;
  // Links open in the player's browser; the window itself never leaves the game.
  webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault();
  });
  webContents.on('before-input-event', (_, input) => {
    if (input.type === 'keyDown' && input.key === 'F11' && process.platform !== 'darwin') window?.setFullScreen(!window.isFullScreen());
  });
  void window.loadURL(origin);
}

async function start(): Promise<void> {
  await app.whenReady();
  // macOS takes copy and paste from the menu. Elsewhere a menu bar would only react to Alt in the middle of a song.
  Menu.setApplicationMenu(
    process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { label: 'View', submenu: [{ role: 'togglefullscreen' }] }, { role: 'windowMenu' }]) : null,
  );
  const port = await listen(PORT).catch(() => listen(0));
  const origin = `http://127.0.0.1:${port}`;
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [`${origin}/*`] }, ({ requestHeaders }, done) =>
    done({ requestHeaders: { ...requestHeaders, 'X-Rhythm-Key': key } }),
  );
  // Writing to the clipboard is for "Copy my look". Reading it stays closed.
  session.defaultSession.setPermissionRequestHandler((_, permission, done) => done(permission === 'fullscreen' || permission === 'clipboard-sanitized-write'));
  openWindow(origin);

  await ready;
  void downloader.warmUp().catch((error) => console.error('[yt-dlp]', error));
  void checkForUpdates();
  setInterval(() => void checkForUpdates(), UPDATE_EVERY_MS);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  let closed = false;
  app.on('before-quit', (event) => {
    if (closed) return;
    // A running yt-dlp and its temporary files go first.
    event.preventDefault();
    closed = true;
    void api.close().finally(() => app.quit());
  });
  start().catch((error: Error) => {
    dialog.showErrorBox('Rhythm could not start', error.message);
    app.exit(1);
  });
}
