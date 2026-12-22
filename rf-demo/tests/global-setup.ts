import { chromium } from '@playwright/test'

export default async function globalSetup() {
  const port = Number(process.env.PW_PORT ?? 5174)
  const baseURL = process.env.PW_BASE_URL ?? `http://127.0.0.1:${port}`
  const channel = process.env.PW_CHANNEL ?? 'msedge'
  if (!baseURL) throw new Error('Playwright baseURL is required for dev-server warmup')

  const browser = await chromium.launch({ channel, headless: true })
  try {
    const page = await browser.newPage({ baseURL })
    await page.route('**/api/**', route => route.abort())
    await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 120_000 })
  } finally {
    await browser.close()
  }
}
