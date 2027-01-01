import { builtinModules } from 'node:module';
import { defineConfig } from 'vite';

/** Bundles the desktop app's main process. The page is the normal build in dist/. */
export default defineConfig({
  publicDir: false,
  build: {
    ssr: 'desktop/main.ts',
    outDir: 'dist-app',
    target: 'node24',
    rollupOptions: { external: ['electron', ...builtinModules, /^node:/], output: { format: 'es', entryFileNames: 'main.js' } },
  },
});
