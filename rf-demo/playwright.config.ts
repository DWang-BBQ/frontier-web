import { defineConfig, devices } from '@playwright/test'

const port = Number(process.env.PW_PORT ?? 5174)
const baseURL = process.env.PW_BASE_URL ?? `http://127.0.0.1:${port}`
const channel = process.env.PW_CHANNEL ?? 'msedge'
const workers = Number(process.env.PW_WORKERS ?? 2)

export default defineConfig({
  testDir: './tests',
  testMatch: /.*\.spec\.ts$/,
  globalSetup: './tests/global-setup.ts',
  fullyParallel: true,
  timeout: 60_000,
  expect: { timeout: 5_000 },
  workers,
  reporter: [
    ['list'],
    ['html', { outputFolder: 'reports/playwright/html', open: 'never' }],
    ['json', { outputFile: 'reports/playwright/results.json' }],
    ['junit', { outputFile: 'reports/playwright/junit.xml' }],
  ],
  use: {
    baseURL,
    serviceWorkers: 'block',
    channel,
    headless: true,
    viewport: { width: 1366, height: 768 },
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'off',
    actionTimeout: 5_000,
    navigationTimeout: 45_000,
  },
  reportSlowTests: null,
  webServer: {
    command: `npm run dev -- --host 127.0.0.1 --port ${port} --strictPort --bypass-lock`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 30_000,
    stdout: 'ignore',
    stderr: 'pipe',
    env: {
      ...process.env,
      BROWSER: 'none',
      VITE_DT_CACHE_DIR: 'node_modules/.vite-dt',
    },
  },
  projects: [
    {
      name: 'edge-headless',
      use: { ...devices['Desktop Edge'], channel },
    },
  ],
})
