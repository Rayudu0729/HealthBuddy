import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    testTimeout: 20000,
    // `npm run coverage` (NFR: >= 60 % of the main backend logic). CLI scripts and the process entry point are excluded.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/server.ts', 'src/seed.ts', 'src/simulate.ts', 'src/latency.ts', 'src/setRole.ts', 'src/voiceLive.ts'],
      reporter: ['text-summary', 'text', 'html', 'json-summary'],
      reportsDirectory: 'coverage',
      thresholds: { lines: 60, statements: 60, functions: 60, branches: 50 },
    },
  },
});
