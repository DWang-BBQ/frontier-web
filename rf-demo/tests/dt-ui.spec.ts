import { test, expect, type Page } from '@playwright/test'
import { sampleBlockedDt } from '../src/dt/model'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => route.abort())
})

const runId = 'dt-ui'
const taskId = 'ISS-053'

function report() {
  return {
    ...sampleBlockedDt,
    id: runId,
    project: 'lab/repo',
    branch: 'feature/dt-ui',
    task_id: taskId,
    started: Date.now(),
  }
}

test('DT frontend launches through /api/dt and renders the returned report', async ({ page }) => {
  const launches: Array<{ body: unknown; headers: Record<string, string> }> = []
  let launchCount = 0

  await mockDtApi(page, () => {
    launchCount += 1
    return { id: runId }
  }, launch => {
    if (launch) launches.push(launch)
  })

  await page.goto('/#dt', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: /有了边界/ })).toBeVisible()
  await expect(page.getByText('lab.example.com')).toBeVisible()

  await page.getByLabel('测试分支或提交').fill('feature/dt-ui')
  await page.getByLabel('DT 项目').selectOption('lab/repo')
  await page.getByLabel('关联 PR / DTS').selectOption(taskId)
  await page.getByRole('button', { name: /执行 DT/ }).click()

  await expect(page).toHaveURL(new RegExp(`#dt/${runId}$`))
  await page.goto(`/#dt/${runId}`, { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: '暂缓合入。' })).toBeVisible()
  await expect(page.getByText('lab/repo')).toBeVisible()
  await expect(page.getByText(taskId)).toBeVisible()

  expect(launchCount).toBe(1)
  expect(launches[0]?.body).toEqual({
    project: 'lab/repo',
    branch: 'feature/dt-ui',
    task_id: taskId,
  })
  expect(launches[0]?.headers['x-frontier']).toBe('dt')
})

async function mockDtApi(
  page: Page,
  createLaunch: () => { id: string },
  onLaunch: (payload: { body: unknown; headers: Record<string, string> }) => void,
) {
  const snapshot = {
    projects: {
      'lab/repo': { available: true, host: 'lab.example.com', busy: false },
    },
    runs: [],
  }

  await page.route('**/api/dt', async route => {
    const request = route.request()
    if (request.method() === 'POST') {
      onLaunch({ body: request.postDataJSON(), headers: request.headers() })
      await route.fulfill({ json: createLaunch() })
      return
    }
    await route.fulfill({ json: snapshot })
  })

  await page.route(`**/api/dt/${runId}`, async route => {
    await route.fulfill({
      json: {
        id: runId,
        project: 'lab/repo',
        branch: 'feature/dt-ui',
        task_id: taskId,
        status: 'completed',
        stage: '报告已同步',
        error: '',
        started: Date.now(),
        duration_ms: 1000,
        report: report(),
      },
    })
  })
}
