import test from 'node:test'
import assert from 'node:assert/strict'
import {
  collectDtsOptionRequests,
  requestSignature,
  resolveDependencyValue,
  pruneDependentValues,
  filterDtsOptions,
} from '../src/dts/dependency.ts'
import { createDtsOptionRequestQueue, isRateLimitError } from '../src/dts/requestQueue.ts'
import { isFieldFilled, normalizeCascadeValues, serializeDtsPayload } from '../src/dts/engine.ts'

const fields = [
  {
    fieldId: '_defectCauseCategory',
    label: '问题根源对象（级联）',
    section: 'locate',
    control: 'cascade',
    required: true,
    cascadeKeys: ['uQbiOriginObjectBigClass', 'uQbiOriginObjectSmallClass'],
    cascadeDependencies: {
      uQbiOriginObjectBigClass: { parentFields: ['sProdNo'], children: [], required: true },
      uQbiOriginObjectSmallClass: {
        parentFields: ['sProdNo', 'uQbiOriginObjectBigClass'],
        children: [],
        required: true,
      },
    },
  },
  {
    fieldId: '_defectType',
    label: '缺陷类型（级联）',
    section: 'locate',
    control: 'cascade',
    required: true,
    cascadeKeys: ['uQbiDefectType', 'uQbiDefectSubType', 'uQbiDefectFirstSubType'],
    cascadeDependencies: {
      uQbiDefectType: {
        parentFields: ['sProdNo', 'uQbiOriginObjectSmallClass'],
        children: [],
        required: true,
      },
    },
  },
  {
    fieldId: 'sSubsystemNo',
    label: '子系统',
    section: 'locate',
    control: 'select',
    required: true,
    dependencyParentFields: ['sProdRNo'],
  },
]

test('跨级联父值能从其它级联字段中解析，且不改变业务编码', () => {
  const values = {
    sProdNo: '264417998',
    uQbiOriginObjectBigClass: '',
    _defectCauseCategory: [
      { key: 'uQbiOriginObjectBigClass', value: 'f8cea052-791b-4b2c-9f70-24deebab525f' },
      { key: 'uQbiOriginObjectSmallClass', value: 'e64eb6ea-ae17-4851-a4d1-3420b260fa89' },
    ],
  }

  assert.equal(resolveDependencyValue('sProdNo', values, fields), '264417998')
  assert.equal(
    resolveDependencyValue('uQbiOriginObjectBigClass', values, fields),
    'f8cea052-791b-4b2c-9f70-24deebab525f',
  )
  assert.equal(
    resolveDependencyValue('uQbiOriginObjectSmallClass', values, fields),
    'e64eb6ea-ae17-4851-a4d1-3420b260fa89',
  )
  assert.equal(resolveDependencyValue('missing', values, fields), undefined)
})

test('真实返回的级联叶子值会组装回复合字段，保留 false 和 null 语义', () => {
  const values = {
    sProdNo: '264417998',
    _defectCauseCategory: '',
    uQbiOriginObjectBigClass: 'f8cea052-791b-4b2c-9f70-24deebab525f',
    uQbiOriginObjectSmallClass: 'e64eb6ea-ae17-4851-a4d1-3420b260fa89',
    _defectType: '',
    uQbiDefectType: '',
    uQbiDefectSubType: undefined,
    uQbiDefectFirstSubType: undefined,
  }
  const normalized = normalizeCascadeValues(fields, values)

  assert.deepEqual(normalized._defectCauseCategory, [
    { key: 'uQbiOriginObjectBigClass', value: 'f8cea052-791b-4b2c-9f70-24deebab525f' },
    { key: 'uQbiOriginObjectSmallClass', value: 'e64eb6ea-ae17-4851-a4d1-3420b260fa89' },
  ])
  assert.deepEqual(normalized._defectType, [
    { key: 'uQbiDefectType', value: null },
    { key: 'uQbiDefectSubType', value: null },
    { key: 'uQbiDefectFirstSubType', value: null },
  ])
})

test('必填级联必须完成全部 required 层级，可选级联全空不生成提交', () => {
  const oneLevel = [
    { key: 'uQbiOriginObjectBigClass', value: 'big' },
    { key: 'uQbiOriginObjectSmallClass', value: null },
  ]
  const bothLevels = [
    { key: 'uQbiOriginObjectBigClass', value: 'big' },
    { key: 'uQbiOriginObjectSmallClass', value: 'small' },
  ]

  assert.equal(isFieldFilled(fields[0], oneLevel), false)
  assert.equal(isFieldFilled(fields[0], bothLevels), true)

  const optionalCascade = {
    fieldId: 'optionalCascade',
    label: '可选级联',
    section: 'other',
    control: 'cascade',
    required: false,
    hidden: false,
    options: [],
    cascadeKeys: ['first', 'second'],
    cascadeDependencies: {
      first: { parentFields: [], children: [], required: true },
      second: { parentFields: [], children: [], required: true },
    },
  }
  const empty = serializeDtsPayload([optionalCascade], { optionalCascade: [
    { key: 'first', value: null },
    { key: 'second', value: null },
  ] }, {}, undefined).dtsInfo
  assert.equal(Object.hasOwn(empty, 'optionalCascade'), false)

  const selected = serializeDtsPayload([optionalCascade], { optionalCascade: [
    { key: 'first', value: 'one' },
    { key: 'second', value: 'two' },
  ] }, {}, undefined).dtsInfo
  assert.deepEqual(selected.optionalCascade, [
    { key: 'first', value: 'one' },
    { key: 'second', value: 'two' },
  ])
})

test('缺陷类型请求使用根源小类作为父值并保持 PBI 协议', () => {
  const values = {
    sProdNo: '264417998',
    sProdRNo: '264418000',
    _defectCauseCategory: [
      { key: 'uQbiOriginObjectBigClass', value: 'f8cea052-791b-4b2c-9f70-24deebab525f' },
      { key: 'uQbiOriginObjectSmallClass', value: 'e64eb6ea-ae17-4851-a4d1-3420b260fa89' },
    ],
    _defectType: [{ key: 'uQbiDefectType', value: 'selected-defect', label: '条件检测' }],
  }
  const requests = collectDtsOptionRequests(fields, values)
  const defectType = requests.find(request => request.id === '_defectType.uQbiDefectType')

  assert.ok(defectType)
  assert.equal(defectType.fieldKey, 'uQbiDefectType')
  assert.deepEqual(defectType.arguments, {
    arg0: 'uQbiDefectType',
    arg1: [
      { dependencyKey: 'sProdNo', dependencyValue: '264417998', productType: 'PBI' },
      { dependencyKey: 'uQbiOriginObjectSmallClass', dependencyValue: 'e64eb6ea-ae17-4851-a4d1-3420b260fa89', productType: 'PBI' },
    ],
    arg2: 'selected-defect',
  })
  assert.ok(requests.some(request => request.id === 'sSubsystemNo'))
})

test('父值缺失时不生成依赖请求，避免 dependencyValue is blank 和 429', () => {
  const requests = collectDtsOptionRequests(fields, {
    sProdNo: '264417998',
    _defectCauseCategory: [
      { key: 'uQbiOriginObjectBigClass', value: 'f8cea052-791b-4b2c-9f70-24deebab525f' },
      { key: 'uQbiOriginObjectSmallClass', value: null },
    ],
  })

  assert.equal(requests.some(request => request.id === '_defectType.uQbiDefectType'), false)
  assert.equal(requests.some(request => request.id === 'sSubsystemNo'), false)
})

test('父级级联变化时递归清空依赖级联和动态下拉', () => {
  const values = {
    sProdRNo: '264418000',
    _defectCauseCategory: [
      { key: 'uQbiOriginObjectBigClass', value: 'old-big' },
      { key: 'uQbiOriginObjectSmallClass', value: 'old-small' },
    ],
    _defectType: [
      { key: 'uQbiDefectType', value: 'old-type' },
      { key: 'uQbiDefectSubType', value: 'old-subtype' },
      { key: 'uQbiDefectFirstSubType', value: 'old-first-subtype' },
    ],
    sSubsystemNo: '1138652507',
  }
  const next = pruneDependentValues(fields, values, '_defectCauseCategory')

  assert.deepEqual(next._defectType, [
    { key: 'uQbiDefectType', value: null },
    { key: 'uQbiDefectSubType', value: null },
    { key: 'uQbiDefectFirstSubType', value: null },
  ])
  assert.equal(next.sSubsystemNo, '1138652507')
})

test('修改级联后不再使用旧的叶子值，普通下拉也会递归清空', () => {
  const initial = normalizeCascadeValues(fields, {
    sProdNo: 'P1', uQbiOriginObjectBigClass: 'old', uQbiOriginObjectSmallClass: 'oldChild',
    uQbiDefectType: 'oldDefect',
  })
  const next = pruneDependentValues(fields, {
    ...initial,
    _defectCauseCategory: [
      { key: 'uQbiOriginObjectBigClass', value: 'new' },
      { key: 'uQbiOriginObjectSmallClass', value: null },
    ],
  }, '_defectCauseCategory')
  assert.equal(next.uQbiOriginObjectSmallClass, null)
  assert.equal(next.uQbiDefectType, null)
  const requests = collectDtsOptionRequests(fields, next)
  assert.equal(requests.some(r => r.fieldKey === 'uQbiDefectType'), false)
  assert.deepEqual(requests.find(r => r.fieldKey === 'uQbiOriginObjectSmallClass').parentValues, ['P1', 'new'])

  const chain = [
    { fieldId: 'module', control: 'select', dependencyParentFields: ['product'] },
    { fieldId: 'group', control: 'select', dependencyParentFields: ['module'] },
  ]
  assert.deepEqual(pruneDependentValues(chain, { module: 'old', group: 'old' }, 'product'), { module: '', group: '' })
})

test('请求签名稳定且保留 false 等非空语义', () => {
  const request = {
    id: 'demo',
    fieldKey: 'demo',
    parentValues: [false, 'code'],
    selected: '',
  }

  assert.equal(requestSignature(request), requestSignature({ ...request }))
  assert.notEqual(requestSignature(request), requestSignature({ ...request, parentValues: ['', 'code'] }))
})

test('可搜索下拉按编码和名称过滤，大小写与空格不敏感', () => {
  const options = [
    { key: 'sub-1', label: 'RRU 软件' },
    { key: 'sub-2', label: 'BBU 硬件' },
  ]

  assert.deepEqual(filterDtsOptions(options, 'rru'), [options[0]])
  assert.deepEqual(filterDtsOptions(options, 'sub-2'), [options[1]])
  assert.deepEqual(filterDtsOptions(options, ''), options)
  assert.deepEqual(filterDtsOptions(options, '不存在'), [])
})

function deferred() {
  let resolve
  let reject
  const promise = new Promise((promiseResolve, promiseReject) => {
    resolve = promiseResolve
    reject = promiseReject
  })
  return { promise, resolve, reject }
}

test('依赖选项请求默认串行执行，相同签名只请求一次', async () => {
  const calls = []
  const first = deferred()
  const second = deferred()
  const queue = createDtsOptionRequestQueue({
    fetchOptions: async arguments_ => {
      calls.push(arguments_.arg0)
      if (calls.length === 1) {
        await first.promise
        return [{ key: 'first', name: '第一项' }]
      }
      await second.promise
      return [{ key: 'second', name: '第二项' }]
    },
    sleep: async () => {},
  })
  const firstRequest = {
    id: 'field.one',
    fieldKey: 'one',
    parentValues: ['parent'],
    selected: '',
    productType: 'PBI',
    arguments: { arg0: 'one' },
  }
  const secondRequest = {
    ...firstRequest,
    id: 'field.two',
    fieldKey: 'two',
    arguments: { arg0: 'two' },
  }

  const firstResult = queue.enqueue(firstRequest)
  const cachedResult = queue.enqueue(firstRequest)
  const secondResult = queue.enqueue(secondRequest)

  assert.deepEqual(calls, ['one'])
  first.resolve()
  assert.deepEqual(await firstResult, [{ key: 'first', label: '第一项' }])
  assert.equal(await cachedResult, await firstResult)
  assert.deepEqual(calls, ['one', 'two'])
  second.resolve()
  assert.deepEqual(await secondResult, [{ key: 'second', label: '第二项' }])
})

test('429 选项请求按指数退避重试，非限流错误不重试', async () => {
  let rateLimitCalls = 0
  const queue = createDtsOptionRequestQueue({
    fetchOptions: async () => {
      rateLimitCalls++
      if (rateLimitCalls < 3) throw Object.assign(new Error('DTS MCP 网关返回 HTTP 429。'), { status: 429 })
      return [{ key: 'ok', name: '成功' }]
    },
    sleep: async () => {},
  })
  const request = {
    id: 'rate-limit',
    fieldKey: 'rateLimit',
    parentValues: ['parent'],
    selected: '',
    productType: 'PBI',
    arguments: { arg0: 'rateLimit' },
  }

  assert.deepEqual(await queue.enqueue(request), [{ key: 'ok', label: '成功' }])
  assert.equal(rateLimitCalls, 3)

  let failureCalls = 0
  const failingQueue = createDtsOptionRequestQueue({
    fetchOptions: async () => {
      failureCalls++
      throw Object.assign(new Error('服务不可用'), { status: 502 })
    },
    sleep: async () => {},
  })
  await assert.rejects(() => failingQueue.enqueue(request), /服务不可用/)
  assert.equal(failureCalls, 1)
})

test('429 错误能被识别，普通错误不触发限流重试', () => {
  assert.equal(isRateLimitError(Object.assign(new Error('HTTP 429'), { status: 429 })), true)
  assert.equal(isRateLimitError(new Error('DTS MCP 网关返回 HTTP 429。')), true)
  assert.equal(isRateLimitError(Object.assign(new Error('服务不可用'), { status: 502 })), false)
  assert.equal(isRateLimitError(new Error('请求失败')), false)
})
