import { existsSync } from 'node:fs'
import { defineConfig, devices } from '@playwright/test'

const port = process.env.E2E_PORT ?? '8099' // give each shard its own
const local = '/opt/pw-browsers/chromium'

export default defineConfig({
  testDir: 'e2e',
  workers: 1, // the tests share one server
  timeout: 20000,
  expect: { timeout: 4000 },
  use: {
    ...devices['Pixel 7'],
    baseURL: `http://localhost:${port}`,
    launchOptions: existsSync(local) ? { executablePath: local } : {},
  },
  webServer: { command: `go run ./internal/e2e -port ${port}`, cwd: '..', url: `http://localhost:${port}/test/previews`, reuseExistingServer: false },
})
