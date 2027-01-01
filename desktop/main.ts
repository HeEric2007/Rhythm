/** The desktop app: the game's own server and its page, in one window. launcher.ts has chosen this version and starts it. */
import { app, BrowserWindow, Menu, session, shell } from 'electron';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { createApi } from '../server/api.ts';
import { createStatic, setSecurityHeaders } from '../server/static.ts';
import type { AppInfo } from '../src/app/appinfo.ts';
import { Downloader } from './downloader.ts';
import type { Launch } from './launcher.ts';
import { Updater } from './updater.ts';

/** Songs and scores belong to the address of the page, so the port has to stay the same. Tests use another one. */
const PORT = Number(process.env.RHYTHM_PORT) || 47630;
const UPDATE_EVERY_MS = 3 * 3600_000;

let window: BrowserWindow | null = null;

/** Called before Electron is ready, by the launcher. */
export async function run(launch: Launch): Promise<void> {
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
  const data = app.getPath('userData');
  const bundled = app.isPackaged ? join(process.resourcesPath, 'ytdlp') : join(app.getAppPath(), 'build', 'ytdlp');
  const downloader = new Downloader(join(data, 'yt-dlp'), bundled);
  const updater = new Updater({
    version: launch.version, shell: launch.shell, home: launch.home, broken: launch.broken, temp: app.getPath('temp'), platform: process.platform,
    testServer: process.env.RHYTHM_DATA && process.env.RHYTHM_UPDATES,
  });
  /** Only this window may use the server, not every page in the player's browser. */
  const key = randomUUID();
  /** Unpacking is work for the whole disk, so the page comes first. */
  const opened = new Promise<void>((done) => app.once('browser-window-created', (_, { webContents }) => webContents.once('did-stop-loading', () => done())));
  const ready = opened.then(() => downloader.prepare()).catch((error) => console.error('[yt-dlp]', error));
  /** Run from the code, it is always that code. */
  const installed = app.isPackaged || !!process.env.RHYTHM_DATA;
  const checked = opened.then(() => (installed ? updater.check() : undefined));
  const api = createApi({ cacheDir: join(data, 'tracks'), rateLimit: Infinity });
  const serveStatic = createStatic(join(launch.root, 'dist'));

  const info = (): AppInfo => ({ version: launch.version, update: updater.update, broken: updater.broken, reached: updater.reached, ytdlp: downloader.version });

  /** What only the app can do, for its own page. */
  async function appRoute(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const [path, query] = (req.url ?? '').split('?');
    if (req.method === 'POST') {
      if (path === '/api/app/healthy') launch.healthy();
      else if (path === '/api/app/check') await updater.check();
      else if (path === '/api/app/update') void updater.get();
      else if (path === '/api/app/restart') restart();
      else return void res.writeHead(404).end();
    } else if (path !== '/api/app') return void res.writeHead(404).end();
    else if (query === 'checked') await checked;
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(info()));
  }

  function restart(): void {
    if (updater.update?.step !== 'ready') return;
    // The installer waits until the app is closed, and opens the new one.
    if (updater.installer) spawn(updater.installer, ['--updated'], { detached: true, stdio: 'ignore' }).unref();
    else app.relaunch();
    app.quit();
  }

  const server = createServer((req, res) => {
    setSecurityHeaders(res);
    // Packing files for a way of a few millimeters only costs time.
    delete req.headers['accept-encoding'];
    if (req.headers['x-rhythm-key'] !== key) {
      res.writeHead(403).end();
      return;
    }
    const url = req.url ?? '/';
    const fail = (error: unknown): void => {
      console.error('[server]', error);
      res.destroy();
    };
    if (/^\/api\/app\b/.test(url)) return void appRoute(req, res).catch(fail);
    // Another version may have a page of the same size and date. Everything in assets/ is named after its content.
    if (!url.startsWith('/assets/')) delete req.headers['if-none-match'];
    const handle = (): void => api.handler(req, res, () => void serveStatic(req, res).catch(fail));
    // Only links need yt-dlp, which has to be unpacked on the first start. The game itself does not wait for it.
    if (/^\/api\/(tracks|health)\b/.test(url)) void ready.then(handle);
    else handle();
  });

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

  await app.whenReady();
  // macOS takes copy and paste from the menu. Elsewhere a menu bar would only react to Alt in the middle of a song.
  Menu.setApplicationMenu(
    process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { label: 'View', submenu: [{ role: 'togglefullscreen' }] }, { role: 'windowMenu' }]) : null,
  );
  const port = await listen(server, PORT).catch(() => listen(server, 0));
  const origin = `http://127.0.0.1:${port}`;
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [`${origin}/*`] }, ({ requestHeaders }, done) =>
    done({ requestHeaders: { ...requestHeaders, 'X-Rhythm-Key': key } }),
  );
  // Writing to the clipboard is for "Copy my look". Reading it stays closed.
  session.defaultSession.setPermissionRequestHandler((_, permission, done) => done(permission === 'fullscreen' || permission === 'clipboard-sanitized-write'));
  openWindow(origin);

  await ready;
  void downloader.warmUp().catch((error) => console.error('[yt-dlp]', error));
  const downloadNewer = (): void => void downloader.update().catch(() => {});
  downloadNewer();
  setInterval(() => {
    downloadNewer();
    if (installed) void updater.check();
  }, UPDATE_EVERY_MS);
}

function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve((server.address() as AddressInfo).port);
    });
  });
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
