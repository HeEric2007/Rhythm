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

export default defineConfig({
  plugins: [api()],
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
  },
});
