import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { createApi } from './server/api.ts';
import type { Api } from './server/api.ts';
import { ISOLATION_HEADERS } from './server/static.ts';

/** Serves /api from the Vite process, with the handler that production uses. */
function api(): Plugin {
  let instance: Api | undefined;
  const mount = (middlewares: { use: (handler: Api['handler']) => unknown }, onClose: (fn: () => void) => void) => {
    // Vitest starts a Vite server too.
    if (process.env.VITEST) return;
    const current = createApi();
    instance = current;
    middlewares.use(current.handler);
    // Ctrl-C would otherwise leave a running yt-dlp behind.
    const interrupt = () => void current.close().finally(() => process.exit(130));
    process.once('SIGINT', interrupt);
    onClose(() => {
      process.off('SIGINT', interrupt);
      void current.close();
    });
  };
  return {
    name: 'rhythm-api',
    configureServer: (server) => mount(server.middlewares, (fn) => server.httpServer?.on('close', fn)),
    configurePreviewServer: (server) => mount(server.middlewares, (fn) => server.httpServer.on('close', fn)),
    closeBundle: () => instance?.close(),
  };
}

/** The start screen is painted before the style sheet of the game has arrived. */
const startFirst: Plugin = {
  name: 'rhythm-start',
  transformIndexHtml: {
    order: 'post',
    handler(html) {
      const sheets: string[] = [];
      const rest = html.replace(/\s*<link rel="stylesheet"[^>]*>/g, (link) => {
        sheets.push(link.trim());
        return '';
      });
      return rest.replace('<div id="app">', `${sheets.join('\n    ')}\n    <div id="app">`);
    },
  },
};

export default defineConfig({
  plugins: [api(), startFirst],
  server: {
    headers: ISOLATION_HEADERS,
    watch: { ignored: ['**/.cache/**', '**/bin/**'] },
  },
  preview: { headers: ISOLATION_HEADERS },
  worker: { format: 'es' },
  build: { target: 'es2022' },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Some tests work through whole songs, which takes a slow or busy computer a while.
    testTimeout: 30_000,
  },
});
