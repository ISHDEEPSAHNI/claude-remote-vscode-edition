import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    globals: false,
    // Several modules expose module-level singletons (broadcastWs/ringBuffer,
    // sessionRegistry, pendingApprovals). Vitest's default threaded pool
    // shares module state across files, which produces flaky cross-file
    // pollution. Forks with isolation gives each file its own process.
    pool: 'forks',
    isolate: true,
    // Several tests use the real ~/.claude-remote path for config + sqlite,
    // so running files in parallel races on the shared filesystem location.
    // Run sequentially across files (within-file tests still run serially).
    fileParallelism: false,
  },
});
