import { defineConfig } from 'vitest/config';

/** Tests of the online server against a real one on this computer. Apart from the others: it takes a few seconds to start. */
export default defineConfig({
  test: { environment: 'node', include: ['online/test/**/*.test.ts'], globalSetup: 'online/test/server.ts', testTimeout: 15_000, fileParallelism: false },
});
