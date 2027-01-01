import { builtinModules } from 'node:module';
import { defineConfig } from 'vite';

/**
 * Bundles the desktop app's main process: the game's part of it, and with `--mode launcher` the part that chooses and
 * starts it. Each is one file that needs no other, because an update replaces only the first. The page is the normal build in dist/.
 */
export default defineConfig(({ mode }) => {
  const name = mode === 'launcher' ? 'launcher' : 'main';
  return {
    publicDir: false,
    build: {
      ssr: `desktop/${name}.ts`,
      outDir: 'dist-app',
      emptyOutDir: name === 'main',
      target: 'node24',
      rollupOptions: { external: ['electron', ...builtinModules, /^node:/], output: { format: 'es', entryFileNames: `${name}.js` } },
    },
  };
});
