import { test, expect, type Locator } from '@playwright/test'
import { getOfflineDtsTransitionConfig } from '../src/dts/fixtures'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/**', route => route.abort())
})

test('offline DTS frontend covers real cascaded fields and dependent clearing', async ({ page }) => {
  await page.goto('/#dts/DTS2026110300546/transition', { waitUntil: 'domcontentloaded' })
  await expect(page.locator('code.dts-id-code', { hasText: 'DTS2026110300546' }).first()).toBeVisible()

  const rootCause = page.locator('#dts-field-_defectCauseCategory')
  const defectType = page.locator('#dts-field-_defectType')
  const trigger = page.locator('#dts-field-pseudoUOughtQbiTrigger')
  await expect(rootCause).toBeVisible()

  async function chooseCascade(
    container: typeof rootCause,
    labels: string[],
    choices: string[],
  ) {
    for (let index = 0; index < labels.length; index++) {
      const selector = container.getByRole('button', { name: new RegExp(labels[index]) })
      await expect(selector).toBeEnabled()
      await selector.click()
      const option = container.getByRole('option', { name: choices[index], exact: true })
      await expect(option).toBeVisible()
      await option.click()
      await expect(selector).toContainText(choices[index])
    }
  }

  const bigClass = rootCause.getByRole('button', { name: /问题根源对象（级联） 根源大类/ })
  await chooseCascade(
    rootCause,
    ['问题根源对象（级联） 根源大类', '问题根源对象（级联） 根源小类'],
    ['软件设计实现', '算法逻辑与边界条件'],
  )
  await expect(rootCause.locator('.dts-cascader-path')).toHaveText('软件设计实现 › 算法逻辑与边界条件')

  await chooseCascade(
    defectType,
    ['缺陷类型（级联） 缺陷大类', '缺陷类型（级联） 缺陷小类', '缺陷类型（级联） 缺陷子类'],
    ['算法与功能实现', '逻辑计算缺陷', '边界/时序分支遗漏'],
  )
  await expect(defectType.locator('.dts-cascader-path')).toHaveText('算法与功能实现 › 逻辑计算缺陷 › 边界/时序分支遗漏')

  await chooseCascade(
    trigger,
    ['应触发因素（级联） 应拦截活动大类', '应触发因素（级联） 活动小类', '应触发因素（级联） 应触发因素'],
    ['开发自验与 DT 门禁', '边界工况与可靠性回归', '深度休眠/符号关断联合场景'],
  )
  await expect(trigger.locator('.dts-cascader-path')).toHaveText('开发自验与 DT 门禁 › 边界工况与可靠性回归 › 深度休眠/符号关断联合场景')

  await bigClass.click()
  const configOption = rootCause.getByRole('option', { name: '配置与接口适配', exact: true })
  await expect(configOption).toBeVisible()
  await configOption.click()
  await expect(rootCause.getByRole('button', { name: /问题根源对象（级联） 根源小类$/ })).toContainText('请选择…')
})

test('offline DTS draft round-trip and submit protection stay local', async ({ page }) => {
  await page.goto('/#dts/DTS2026110300546/transition', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '调整', exact: true }).click()
  const handler = page.locator('#dts-field-sHandlers input').first()
  await expect(handler).toHaveValue(/赵工/)

  await handler.fill('')
  await page.getByRole('button', { name: '返回列表' }).click()
  await expect(page.locator('.dts-modal', { hasText: '有未保存的走单修改' })).toBeVisible()
  await page.getByRole('button', { name: '继续编辑' }).click()

  await page.getByRole('button', { name: /核对走单/ }).click()
  await expect(page.getByText('共有 1 项校验未通过')).toBeVisible()
  await expect(page.getByRole('dialog', { name: '确认走单' })).toBeHidden()

  await page.getByRole('button', { name: /保存到 DTS 草稿/ }).click()
  await expect(page.getByText('已保存到本地演示草稿')).toBeVisible()

  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(page.locator('#dts-field-sHandlers input').first()).toHaveValue('')
  await expect(page.getByText('本地演示草稿（离线模式）')).toBeVisible()

  await page.locator('#dts-field-sHandlers input').first().fill('赵工 00106218')
  await page.getByRole('button', { name: /核对走单/ }).click()
  const confirm = page.getByRole('dialog', { name: '确认走单' })
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: '查看提交 JSON' }).click()
  await expect(confirm.locator('.dts-submit-json')).toContainText('"expectedNodeNo": "DTS009"')
  await expect(confirm.locator('.dts-submit-json')).toContainText('"targetNodeNo": "DTS010"')
})

test('clearing the selected event blocks execution until another event is chosen', async ({ page }) => {
  await page.goto('/#dts/DTS2026110300546/transition', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '调整', exact: true }).click()
  const event = page.locator('#dts-field-eventNo')
  await event.getByRole('button', { name: '清空选择' }).click()
  await page.getByRole('button', { name: /核对走单/ }).click()
  await expect(event.locator('.dts-field-err')).toContainText('请选择处理方式')
  await expect(page.getByRole('dialog', { name: '确认走单' })).toBeHidden()
})

test('dynamic option labels stay visible while the preview submits only codes', async ({ page }) => {
  const id = 'DTS-MOCK'
  const base = getOfflineDtsTransitionConfig('DTS2026110300546')
  if (!base) throw new Error('offline DTS fixture is missing')
  await page.route(`**/api/dts/tickets/${id}/transition-config`, route => route.fulfill({ json: {
    ...base, id, isDemo: false, draft: null,
    initialValues: { eventNo: 'DTSE0910', product: 'P001' },
    fields: [{
      fieldId: 'module', label: '所属模块', section: 'flow', control: 'select',
      required: true, dependencyParentFields: ['product'], cfSearcherType: 'DTS',
    }],
  } }))
  await page.route('**/api/dts/fields/options', route => {
    expect(route.request().postDataJSON()).toEqual({
      kind: 'dependency',
      arguments: {
        arg0: 'module',
        arg1: [{ dependencyKey: 'product', dependencyValue: 'P001', productType: 'DTS' }],
        arg2: '',
      },
    })
    return route.fulfill({ json: { kind: 'dependency', result: [{ key: 'M001', name: '射频模块' }] } })
  })
  await page.goto(`/#dts/${id}/transition`, { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '所属模块' }).click()
  await page.getByRole('option', { name: '射频模块' }).click()
  await page.getByRole('button', { name: /核对走单/ }).click()
  const confirm = page.getByRole('dialog', { name: '确认走单' })
  await expect(confirm).toContainText('射频模块')
  await confirm.getByRole('button', { name: '查看提交 JSON' }).click()
  await expect(confirm.locator('.dts-submit-json')).toContainText('"module": "M001"')
  await expect(confirm.locator('.dts-submit-json')).not.toContainText('射频模块')
})

test('mocked DTS production path saves and executes each operation exactly once', async ({ page }) => {
  const fixtureId = 'DTS2026110300546'
  const config = getOfflineDtsTransitionConfig(fixtureId)
  if (!config) throw new Error('offline DTS fixture is missing')
  const productionConfig = { ...config, isDemo: false }
  let draftCalls = 0
  let executeCalls = 0

  await page.route(`**/api/dts/tickets/${fixtureId}/transition-config`, async route => {
    await route.fulfill({ json: productionConfig })
  })
  await page.route(`**/api/dts/tickets/${fixtureId}/draft`, async route => {
    draftCalls += 1
    await new Promise(resolve => setTimeout(resolve, 200))
    await route.fulfill({ json: { id: fixtureId, saved: true, result: null } })
  })
  await page.route(`**/api/dts/tickets/${fixtureId}/execute`, async route => {
    executeCalls += 1
    await new Promise(resolve => setTimeout(resolve, 200))
    await route.fulfill({ json: { id: fixtureId, executed: true, result: null } })
  })

  await page.goto(`/#dts/${fixtureId}/transition`, { waitUntil: 'domcontentloaded' })
  const saveButton = page.getByRole('button', { name: /保存到 DTS 草稿/ })
  await expect(saveButton).toBeVisible()
  await dispatchClickTwice(saveButton)
  await expect(page.getByText('已保存到远端 DTS 草稿，节点保持不变。')).toBeVisible()
  expect(draftCalls).toBe(1)

  await page.getByRole('button', { name: /核对走单/ }).click()
  const confirmButton = page.getByRole('button', { name: /^确认走单$/ })
  await expect(confirmButton).toBeVisible()
  await dispatchClickTwice(confirmButton)
  await expect.poll(() => executeCalls).toBe(1)
  await expect(page).not.toHaveURL(new RegExp(`#dts/${fixtureId}/transition$`), { timeout: 10_000 })
})

test('mocked DTS 429 failures do not retry drafts or formal execution', async ({ page }) => {
  const fixtureId = 'DTS2026110300546'
  const config = getOfflineDtsTransitionConfig(fixtureId)
  if (!config) throw new Error('offline DTS fixture is missing')
  const productionConfig = { ...config, isDemo: false }
  let draftCalls = 0
  let executeCalls = 0

  await page.route(`**/api/dts/tickets/${fixtureId}/transition-config`, async route => {
    await route.fulfill({ json: productionConfig })
  })
  await page.route(`**/api/dts/tickets/${fixtureId}/draft`, async route => {
    draftCalls += 1
    await route.fulfill({ json: { detail: '模拟限流：测试不重试草稿' }, status: 429 })
  })
  await page.route(`**/api/dts/tickets/${fixtureId}/execute`, async route => {
    executeCalls += 1
    await route.fulfill({ json: { detail: '模拟限流：测试不重试走单' }, status: 429 })
  })

  await page.goto(`/#dts/${fixtureId}/transition`, { waitUntil: 'domcontentloaded' })
  const saveButton = page.getByRole('button', { name: /保存到 DTS 草稿/ })
  await expect(saveButton).toBeVisible()
  await dispatchClickTwice(saveButton)
  await expect(page.getByText('模拟限流：测试不重试草稿')).toBeVisible()
  await expect.poll(() => draftCalls).toBe(1)

  await page.getByRole('button', { name: /核对走单/ }).click()
  const confirmButton = page.getByRole('button', { name: /^确认走单$/ })
  await expect(confirmButton).toBeVisible()
  await dispatchClickTwice(confirmButton)
  await expect(page.getByText('模拟限流：测试不重试走单')).toBeVisible()
  await expect.poll(() => executeCalls).toBe(1)
})

async function dispatchClickTwice(locator: Locator) {
  await locator.evaluate(element => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}
