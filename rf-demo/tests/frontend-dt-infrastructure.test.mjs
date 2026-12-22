import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const read = file => readFile(new URL('../' + file, import.meta.url), 'utf8')

test('frontend DT infrastructure keeps development and Playwright Vite caches isolated', async () => {
  const viteConfig = await read('vite.config.ts')
  const playwrightConfig = await read('playwright.config.ts')

  assert.match(
    viteConfig,
    /cacheDir:\s*process\.env\.VITE_DT_CACHE_DIR\s*\?\?\s*'node_modules\/\.vite'/,
    'Vite must bind VITE_DT_CACHE_DIR to cacheDir',
  )
  assert.match(
    playwrightConfig,
    /VITE_DT_CACHE_DIR:\s*'node_modules\/\.vite-dt'/,
    'Playwright must use a dedicated dependency cache',
  )
  assert.notEqual('node_modules/.vite', 'node_modules/.vite-dt')
})

test('DT UI test data is repository-owned rather than a mutable production record', async () => {
  const dtUi = await read('tests/dt-ui.spec.ts')
  const tracking = await read('src/tracking.ts')

  assert.match(dtUi, /const taskId = 'ISS-053'/)
  assert.match(tracking, /DTS_SAMPLE_IDS = new Set\(\[.*'ISS-053'/s)
})

test('frontend DT infrastructure runs beside a manual Vite dev server', async () => {
  const playwrightConfig = await read('playwright.config.ts')

  assert.match(
    playwrightConfig,
    /--strictPort --bypass-lock/,
    'Playwright must bypass Vite command-lock so automated DT can run while the DT page stays open',
  )
})

test('frontend DT warmup allows a cold Vite dependency cache to finish', async () => {
  const globalSetup = await read('tests/global-setup.ts')

  assert.match(globalSetup, /page\.route\('\*\*\/api\/\*\*', route => route\.abort\(\)\)/)
  assert.match(
    globalSetup,
    /timeout:\s*120_000/,
    'Global setup must outlive first-run Vite optimization and module transformation',
  )
})
