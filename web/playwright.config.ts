import { existsSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { defineConfig, devices } from '@playwright/test'

// A test resets its server, so each worker has its own, at the ports from here on.
const first = Number(process.env.E2E_PORT ?? 8099), workers = Math.min(4, availableParallelism())
const address = (n: number) => `http://localhost:${first + n}`
const local = '/opt/pw-browsers/chromium'

export default defineConfig({
  testDir: 'e2e',
  workers,
  fullyParallel: true,
  timeout: 60000, // a busy computer is slow, not wrong
  expect: { timeout: 4000 },
  use: {
    ...devices['Pixel 7'],
    baseURL: address(Number(process.env.TEST_PARALLEL_INDEX ?? 0)),
    launchOptions: {
      ...(existsSync(local) && { executablePath: local }),
      args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'], // no test waits for another site
    },
  },
  webServer: Array.from({ length: workers }, (_, n) => ({ command: `go run ./internal/e2e -port ${first + n}`, cwd: '..', url: address(n) + '/test/previews', reuseExistingServer: false })),
})
