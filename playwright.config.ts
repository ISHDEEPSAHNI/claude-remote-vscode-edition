import { defineConfig } from 'playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false, // sequential — tests share the server and must not race
  workers: 1,           // one worker prevents parallel server-state conflicts
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 40_000,
  use: {
    baseURL: 'http://127.0.0.1:4000',
    headless: false,                    // VISIBLE browser window
    viewport: { width: 390, height: 844 }, // iPhone 14-sized
    screenshot: 'on',                   // capture screenshot at every test step
    trace: 'on',                        // full DOM trace for debugging
    video: 'retain-on-failure',
    actionTimeout: 8_000,
    navigationTimeout: 15_000,
  },
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
  ],
  outputDir: 'test-results',
});
