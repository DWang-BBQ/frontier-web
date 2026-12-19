import { PROFILE_NAME } from '../data.ts'
import { track, type Tracked } from '../tracking.ts'
import type {
  DtsDraftData,
  DtsFieldOption,
  DtsFieldSchema,
  DtsHandlerCandidate,
  DtsTicket,
  DtsTicketDetail,
  DtsTransitionConfig,
} from './types.ts'

const DEMO_DRAFT_KEY = 'frontier.dts.demo.drafts.v1'

export const DEMO_HANDLER_DIRECTORY: DtsHandlerCandidate[] = [
  { name: '陈工', employeeId: '00102841', team: 'RF DPD 核心组' },
  { name: '周工', employeeId: '00103912', team: '嵌入式控制组' },
  { name: '林工', employeeId: '00105104', team: '系统验证组' },
  { name: '赵工', employeeId: '00106218', team: '射频架构审核组' },
  { name: '吴工', employeeId: '00107425', team: 'TSE 回归组' },
]

const DEFECT_CAUSE_OPTIONS: DtsFieldOption[] = [
  {
    key: '00d73ffa-37c1-4c00-8c12-15e33322d8db',
    label: '软件设计实现',
    children: [
      { key: '7a69bafe-aece-46ba-ace3-2e85ab8e8471', label: '算法逻辑与边界条件' },
      { key: '9c11d4e0-221a-4b90-81ad-4120c7f21099', label: '状态机同步与并发保护' },
    ],
  },
  {
    key: '3f88a1c2-910b-4a77-8f00-112233445566',
    label: '配置与接口适配',
    children: [
      { key: '4b77e2d1-821c-4c88-9a11-665544332211', label: '平台映射与参数表' },
    ],
  },
]

const DEFECT_TYPE_OPTIONS: DtsFieldOption[] = [
  {
    key: '85eb8a18-74ee-4470-8182-2df9a89938ab',
    label: '算法与功能实现',
    children: [
      {
        key: '20220905A0G000PUTEJ',
        label: '逻辑计算缺陷',
        children: [
          { key: '20220905A0G000PUTEJ', label: '边界/时序分支遗漏' },
          { key: '20220905A0G000PUX99', label: '定点精度或溢出' },
        ],
      },
    ],
  },
  {
    key: '71ab9c10-63dd-4120-9041-1ea0b99123cd',
    label: '接口与状态异常',
    children: [
      {
        key: '20221018B1C0009ABCD',
        label: '并发与重入异常',
        children: [
          { key: '20221018B1C0009ABCE', label: '低功耗切换残留状态' },
        ],
      },
    ],
  },
]

const OUGHT_TRIGGER_OPTIONS: DtsFieldOption[] = [
  {
    key: '20221101P100005SD4N',
    label: '开发自验与 DT 门禁',
    children: [
      {
        key: '20220905A0G000PUTEJ',
        label: '边界工况与可靠性回归',
        children: [
          { key: '20220905A0G000PUTEJ', label: '深度休眠/符号关断联合场景' },
          { key: '20220905A0G000PUZ11', label: '多载波切换压测' },
        ],
      },
    ],
  },
]

const SUBSYSTEM_OPTIONS: DtsFieldOption[] = [
  { key: '1136507719', label: 'RRU 软件' },
  { key: '1136507720', label: '系统架构' },
  { key: '1136507725', label: 'RF 算法平台' },
]

const MODULE_OPTIONS: DtsFieldOption[] = [
  { key: '1136507783', label: 'DPD 控制面' },
  { key: '1136507788', label: '需求变更CR' },
  { key: '1136507791', label: '低功耗调度' },
]

const PERCEPTION_OPTIONS: DtsFieldOption[] = [
  { key: 'NON_CR', label: '非CR单' },
  { key: 'MINOR_CR', label: '规格轻微变化' },
  { key: 'MAJOR_CR', label: '客户可感知变更' },
]

export const DTS009_FIELDS: DtsFieldSchema[] = [
  {
    fieldId: 'sHandlers',
    label: '下一步处理人 / 审核人',
    section: 'flow',
    control: 'handler',
    required: true,
    editable: true,
    placeholder: '搜索姓名或工号，多人用英文分号分隔（如 陈工 00102841）',
  },
  {
    fieldId: 'bIsNoModify',
    label: '无需修改',
    section: 'flow',
    control: 'boolean',
    required: true,
    editable: true,
    booleanLabels: ['是（无需修改代码）', '否（需要修改代码）'],
    help: '确认本次有代码改动时选择“否”，将提交布尔值 false 并展开修改与验证项。',
  },
  {
    fieldId: 'sReasonAnalysis',
    label: '原因分析',
    section: 'locate',
    control: 'richtext',
    required: true,
    editable: true,
    placeholder: '填写问题引入版本、根因链路、定位日志依据及重复单排查情况…',
  },
  {
    fieldId: '_defectCauseCategory',
    label: '问题根源对象（级联）',
    section: 'locate',
    control: 'cascade',
    required: true,
    editable: true,
    cascadeKeys: ['uQbiOriginObjectBigClass', 'uQbiOriginObjectSmallClass'],
    cascadeLabels: ['根源大类', '根源小类'],
    options: DEFECT_CAUSE_OPTIONS,
    relations: [{ when: { fieldId: 'bIsNoModify', equals: true }, set: { required: false, hidden: true } }],
  },
  {
    fieldId: '_defectType',
    label: '缺陷类型（级联）',
    section: 'locate',
    control: 'cascade',
    required: true,
    editable: true,
    cascadeKeys: ['uQbiDefectType', 'uQbiDefectSubType', 'uQbiDefectFirstSubType'],
    cascadeLabels: ['缺陷大类', '缺陷小类', '缺陷子类'],
    options: DEFECT_TYPE_OPTIONS,
    relations: [{ when: { fieldId: 'bIsNoModify', equals: true }, set: { required: false, hidden: true } }],
  },
  {
    fieldId: 'pseudoUOughtQbiTrigger',
    label: '应触发因素（级联）',
    section: 'locate',
    control: 'cascade',
    required: true,
    editable: true,
    cascadeKeys: ['uOughtQbiActivityBigClassNo', 'uOughtQbiActivitySmallClass', 'uOughtQbiTrigger'],
    cascadeLabels: ['应拦截活动大类', '活动小类', '应触发因素'],
    options: OUGHT_TRIGGER_OPTIONS,
    relations: [{ when: { fieldId: 'bIsNoModify', equals: true }, set: { required: false, hidden: true } }],
  },
  {
    fieldId: 'bIsNetLocation',
    label: '是否运用网上问题定位手段可定位',
    section: 'locate',
    control: 'boolean',
    required: true,
    editable: true,
    booleanLabels: ['是', '否'],
  },
  {
    fieldId: 'GenerateByAI',
    label: '引入缺陷代码是否 AI 生成',
    section: 'locate',
    control: 'tristate',
    required: true,
    editable: true,
    help: '保留三态（是 / 否 / 暂未指定 null），由处理人自行判断，不预选。',
  },
  {
    fieldId: 'bIsSuspectedVUL',
    label: '是否自研代码安全漏洞',
    section: 'locate',
    control: 'tristate',
    required: true,
    editable: true,
    help: '保留三态（是 / 否 / 暂未指定 null），由处理人自行判断，不预选。',
  },
  {
    fieldId: 'sAchieveDescibe',
    label: '实现说明',
    section: 'modify',
    control: 'richtext',
    required: true,
    editable: true,
    placeholder: '填写具体修改点、方案评审与检视结果、开发自验证及合入版本…',
    relations: [
      { when: { fieldId: 'bIsNoModify', equals: true }, set: { required: false, hidden: true } },
      { when: { fieldId: 'eventNo', equals: 'DTSE0904' }, set: { required: false, hidden: false } },
    ],
  },
  {
    fieldId: 'sModifyDocument',
    label: '修改文件清单 / MR 链接',
    section: 'modify',
    control: 'multiline',
    required: true,
    editable: true,
    placeholder: '粘贴 MR 链接与改动文件说明，每行一条…',
    relations: [
      { when: { fieldId: 'bIsNoModify', equals: true }, set: { required: false, hidden: true } },
      { when: { fieldId: 'eventNo', equals: 'DTSE0904' }, set: { required: false, hidden: false } },
    ],
  },
  {
    fieldId: 'sTestSuggest',
    label: '测试建议',
    section: 'test',
    control: 'multiline',
    required: false,
    editable: true,
    placeholder: '填写受影响芯片平台、模块、回归范围与通过标准…',
    relations: [
      { when: { fieldId: 'bIsNoModify', equals: true }, set: { required: false, hidden: true } },
    ],
  },
  {
    fieldId: 'sTestReport',
    label: '开发人员测试报告',
    section: 'test',
    control: 'richtext',
    required: true,
    editable: true,
    placeholder: '填写涉及版本、环境、步骤与结果；支持 Ctrl+V 粘贴截图或关联测试报告文档…',
    relations: [
      { when: { fieldId: 'bIsNoModify', equals: true }, set: { required: false, hidden: true } },
      { when: { fieldId: 'eventNo', equals: 'DTSE0904' }, set: { required: false, hidden: false } },
    ],
  },
  {
    fieldId: 'sAttachment',
    label: '附件与测试文档',
    section: 'test',
    control: 'attachment',
    required: false,
    editable: true,
    help: '可上传测试报告或日志归档，勾选“测试报告文档”可作为提交审核时的有效测试举证。',
  },
  {
    fieldId: 'sHandleSuggest',
    label: '处理意见',
    section: 'opinion',
    control: 'multiline',
    required: true,
    editable: true,
    placeholder: '概括定位结论、处理结果与提请审核关注项…',
  },
  {
    fieldId: 'sSubsystemNo',
    label: '子系统',
    section: 'other',
    control: 'select',
    required: true,
    editable: true,
    options: SUBSYSTEM_OPTIONS,
  },
  {
    fieldId: 'sModuleNo',
    label: '模块',
    section: 'other',
    control: 'select',
    required: false,
    editable: true,
    options: MODULE_OPTIONS,
  },
  {
    fieldId: 'isProductPerceptionChanges',
    label: '产品感知变更',
    section: 'other',
    control: 'select',
    required: false,
    editable: true,
    options: PERCEPTION_OPTIONS,
  },
]

export const OFFLINE_DTS_TICKETS: DtsTicket[] = [
  {
    id: 'DTS2026110300546',
    title: '【27B】【宽带射频】【可靠性回归】多载波开启符号关断并执行进退深度休眠，部分通道 DPD 初始化状态异常未收敛',
    status: 'DTS009',
    statusName: '开发人员实施修改',
    flowState: 'FS00',
    flowStateName: '处理中',
    severity: 'Major',
    severityName: '严重',
    product: 'RF-Platform',
    version: 'V600R027C10B008',
    url: 'https://dts.example.com/ticket/DTS2026110300546',
    handler: `${PROFILE_NAME} 00100001`,
    creator: '吴工 00107425',
    createdAt: '2026-11-03 10:15:20',
  },
  {
    id: 'DTS2018070500731',
    title: '【长单号布局回归】【多频段】双频单发 BANDB 1L 场景下 NCGL 映射参数与 6229 平台路径不一致导致增益告警',
    status: 'DTS009',
    statusName: '开发人员实施修改',
    flowState: 'FS00',
    flowStateName: '处理中',
    severity: 'Critical',
    severityName: '致命',
    product: 'RF-DPD-Core',
    version: 'V600R027C10B002',
    url: 'https://dts.example.com/ticket/DTS2018070500731',
    handler: `${PROFILE_NAME} 00100001`,
    creator: '林工 00105104',
    createdAt: '2026-07-05 09:42:11',
  },
  {
    id: 'DTS2026011400970',
    title: '【26B】【低频 MM】【质量深耕】多模载波开启符号关断后执行进退深度休眠可靠性，概率性部分通道校准启动失败且状态无法切到 5',
    status: 'DTS014',
    statusName: '已闭环',
    flowState: 'FS99',
    flowStateName: '已结束',
    severity: 'Major',
    severityName: '严重',
    product: 'RF-Platform',
    version: 'V600R019C10B004',
    url: 'https://dts.example.com/ticket/DTS2026011400970',
    handler: '陈工 00102841',
    creator: '林工 00105104',
    createdAt: '2026-01-14 14:19:50',
  },
]

export const OFFLINE_DTS_FIXTURE_IDS = new Set(OFFLINE_DTS_TICKETS.map(t => t.id))

export function isOfflineDtsFixtureId(id: string): boolean {
  return OFFLINE_DTS_FIXTURE_IDS.has(id)
}

export const OFFLINE_DTS_DETAILS: Record<string, DtsTicketDetail> = {
  DTS2026011400970: {
    id: 'DTS2026011400970',
    title: OFFLINE_DTS_TICKETS[2].title,
    flowName: '提单>修改>审核>组织>回归_无线',
    flowState: 'FS99',
    flowStateName: '已结束',
    statusCode: 'DTS014',
    statusName: '已闭环',
    severity: 'Major',
    severityName: '严重',
    product: 'RF-Platform',
    version: 'V600R019C10B004',
    creator: '林工 00105104',
    createdAt: '2026-01-14 14:19:50',
    currentHandler: '陈工 00102841',
    remoteUrl: 'https://dts.example.com/ticket/DTS2026011400970',
    pbiId: '264892101',
    detailDesc: [
      '<p><strong>【操作步骤】</strong>多模载波开启符号关断，循环执行进退深度休眠可靠性压测（间隔 90 秒，连续 40 轮）。</p>',
      '<p><strong>【异常现象】</strong>退出深度休眠后，概率性出现 2 个通道校准状态机卡在 State 3，无法切换到 State 5，ACLR 恶化约 6 dB。</p>',
      '<p><strong>【模块日志】</strong>已归档现场运行日志与寄存器快照：<a href="https://logs.example.com/rf/20260114/sleep_cycle_ch2.tar.gz">sleep_cycle_ch2.tar.gz</a>，补充对比日志：<a href="https://logs.example.com/rf/20260114/ahcs_reg_dump.txt">ahcs_reg_dump.txt</a>。</p>',
      '<table><thead><tr><th>通道</th><th>休眠前状态</th><th>唤醒后状态</th><th>ACLR (dBc)</th></tr></thead><tbody><tr><td>CH0</td><td>5</td><td>5</td><td>-48.6</td></tr><tr><td>CH2</td><td>5</td><td>3 (异常)</td><td>-41.9</td></tr></tbody></table>',
    ].join(''),
    recurrenceCondition: '',
    recurrenceType: '有条件概率重现',
    recurrenceTimes: '3 / 40 次',
    nodeRecords: [
      {
        nodeCode: 'DTS001',
        nodeName: '提单',
        handler: '林工 00105104',
        handledAt: '2026-01-14 14:19:50',
        eventName: 'DTSE0109 · 提交开发人员实施修改',
        extraFields: [
          { label: '特性 / 子系统 / 模块', value: '节能 / RRU 软件 / DPD 控制面' },
          { label: '结果影响', value: '功能性 / 功能正确性' },
          { label: '来源说明', value: '本产品提单 / 手工测试执行' },
        ],
      },
      {
        nodeCode: 'DTS009',
        nodeName: '开发修改',
        handler: '陈工 00102841',
        handledAt: '2026-01-15 16:13:34',
        eventName: 'DTSE0910 · 提交审核人员审核修改',
        reasonAnalysis: '<p>1、问题引入：26A 深度休眠快速唤醒特性引入。</p><p>2、根因分析：小数时延计算函数在唤醒首帧读取了休眠前残留缓存，导致相位补偿越界，校准状态机停留在 State 3。</p>',
        achieveDescribe: '<p>1、具体修改点：在深度休眠退出回调中复位小数时延滤波器上下文，并增加越界保护。</p><p>2、代码检视与 PC_LINT：均通过，无新增告警。</p><p>3、合入版本：V600R019C10B004 主线。</p>',
        modifyDocument: [
          'https://codehub.example.com/rf-lab/rf-dpd-core/merge_requests/321',
          'https://codehub.example.com/rf-lab/rf-dpd-core/merge_requests/322',
          '1、通道配置文件：不涉及',
          '2、软核代码：Amc 小数时延计算函数与唤醒复位流程',
        ].join('\n'),
        testSuggest: [
          '1、修改影响平台芯片（细化到芯片）：8211',
          '2、修改影响模块：低频多通道射频板',
          '3、详细测试建议：原场景回归验证，连续进退深度休眠 50 轮无异常',
          '4、问题单是否和测试提单人和 TSE 澄清（尤其 TR5 后）：Y',
        ].join('\n'),
        testReport: '<p>1、涉及版本：26B 主线修复，同步验证 27B。</p><p>2、测试结论：8211 单板连续进退深度休眠 50 轮，全部通道正常切至 State 5，ACLR 稳定优于 -48.2 dBc。</p>',
        handleSuggest: '已完成小数时延上下文复位修复并通过 50 轮深度休眠压测，提请审核 MR !321 / !322。',
      },
      {
        nodeCode: 'DTS010',
        nodeName: '审核修改',
        handler: '赵工 00106218',
        handledAt: '2026-01-16 14:35:10',
        eventName: 'DTSE1012 · 提交测试经理组织测试',
        reviewerSuggest: '<p>1、修改检视是否完成[Y/N]：Y</p><p>2、UT/DT 单元测试是否按要求完成[Y/N]：Y</p><p>3、合入路标版本与风险评估确认通过。</p>',
        extraFields: [
          { label: '合入路标版本 (_sBugFixVersion)', value: 'sProdNo=264892101 / sBackReleaseNo=263551626 / sBackBaseLineNo=264892101' },
        ],
      },
    ],
    flowLogs: [
      { time: '2026-01-14 14:19:50', fromNode: 'DTS001 提单', toNode: 'DTS009 开发修改', eventName: 'DTSE0109', actor: '林工 00105104', comment: '提交开发人员定位修改' },
      { time: '2026-01-15 16:13:34', fromNode: 'DTS009 开发修改', toNode: 'DTS010 审核修改', eventName: 'DTSE0910', actor: '陈工 00102841', comment: '提交审核 MR !321 / !322' },
      { time: '2026-01-16 14:35:10', fromNode: 'DTS010 审核修改', toNode: 'DTS012 组织测试', eventName: 'DTSE1012', actor: '赵工 00106218', comment: '代码检视与自验报告核对通过' },
      { time: '2026-01-18 11:08:22', fromNode: 'DTS013 回归测试', toNode: 'DTS014 已闭环', eventName: 'DTSE1314', actor: '吴工 00107425', comment: '回归 50 轮全部通过，闭环' },
    ],
    bizLogs: [
      { time: '2026-01-15 16:13:34', actor: '陈工 00102841', field: 'bIsNoModify', oldValue: 'null', newValue: 'false' },
      { time: '2026-01-15 16:13:34', actor: '陈工 00102841', field: 'sModifyDocument', oldValue: '（空）', newValue: 'MR !321, MR !322' },
      { time: '2026-01-16 14:35:10', actor: '赵工 00106218', field: '_sBugFixVersion', oldValue: '（空）', newValue: 'V600R019C10B004' },
    ],
    attachments: [
      { fileUrl: '/202601/sleep-regression-report.pdf', fileName: 'sleep-regression-report.pdf', fileSize: '1.8MB', nodeName: 'DTS009 开发修改', uploadedBy: '陈工 00102841', uploadedAt: '2026-01-15 16:10', isTestReport: true, status: 'uploaded' },
      { fileUrl: '/202601/ch2-aclr-wave.png', fileName: 'ch2-aclr-wave.png', fileSize: '420KB', nodeName: 'DTS009 开发修改', uploadedBy: '陈工 00102841', uploadedAt: '2026-01-15 16:11', status: 'uploaded' },
    ],
    autoLog: '',
    logfilesAndKeywords: '',
    relatedTickets: [
      { relationType: '同类历史问题', id: 'DTS2026110300546', title: OFFLINE_DTS_TICKETS[0].title, statusName: '开发人员实施修改', flowState: 'FS00' },
      { relationType: '关联跟踪单', id: 'DTS2018070500731', title: OFFLINE_DTS_TICKETS[1].title, statusName: '开发人员实施修改', flowState: 'FS00' },
    ],
    hasDraft: false,
    canTransition: false,
    transitionDisabledReason: '当前状态不可走单',
  },

  DTS2026110300546: {
    id: 'DTS2026110300546',
    title: OFFLINE_DTS_TICKETS[0].title,
    flowName: '提单>修改>审核>组织>回归_无线',
    flowState: 'FS00',
    flowStateName: '处理中',
    statusCode: 'DTS009',
    statusName: '开发人员实施修改',
    severity: 'Major',
    severityName: '严重',
    product: 'RF-Platform',
    version: 'V600R027C10B008',
    creator: '吴工 00107425',
    createdAt: '2026-11-03 10:15:20',
    currentHandler: `${PROFILE_NAME} 00100001`,
    remoteUrl: 'https://dts.example.com/ticket/DTS2026110300546',
    pbiId: '264892208',
    detailDesc: [
      '<p><strong>【操作步骤】</strong>1. 开启多载波符号关断；2. 连续执行 20 次深度休眠与快速唤醒；3. 观察各通道 DPD 初始化状态与邻道指标。</p>',
      '<p><strong>【异常现象】</strong>约 15% 概率出现通道 3/4 初始化停滞在收敛前阶段，状态未切至正常闭环态。</p>',
      '<p><strong>【日志链接】</strong>抓包日志见 <a href="https://logs.example.com/rf/20261103/dpd_wakeup_trace.log">dpd_wakeup_trace.log</a>。</p>',
    ].join(''),
    recurrenceCondition: '多载波 + 符号关断开启 + 深度休眠连续进退 ≥ 10 轮',
    recurrenceType: '有条件概率重现',
    recurrenceTimes: '3 / 20 次',
    nodeRecords: [
      {
        nodeCode: 'DTS001',
        nodeName: '提单',
        handler: '吴工 00107425',
        handledAt: '2026-11-03 10:15:20',
        eventName: 'DTSE0109 · 提交开发人员实施修改',
        extraFields: [
          { label: '特性 / 子系统 / 模块', value: '节能 / RRU 软件 / DPD 控制面' },
        ],
      },
    ],
    flowLogs: [
      { time: '2026-11-03 10:15:20', fromNode: 'DTS001 提单', toNode: 'DTS009 开发修改', eventName: 'DTSE0109', actor: '吴工 00107425', comment: '请结合 26B 历史单排查快速唤醒时序' },
    ],
    bizLogs: [
      { time: '2026-11-03 10:30:00', actor: '吴工 00107425', field: 'sHandlers', oldValue: '未分配', newValue: `${PROFILE_NAME} 00100001` },
    ],
    attachments: [
      { fileUrl: '/202611/dpd-wakeup-regression.pdf', fileName: 'dpd-wakeup-regression.pdf', fileSize: '1.4MB', nodeName: 'DTS009 草稿', uploadedBy: `${PROFILE_NAME} 00100001`, uploadedAt: '2026-11-04 18:20', isTestReport: true, status: 'uploaded' },
    ],
    autoLog: 'https://logs.example.com/rf/20261103/auto_dpd_summary.txt',
    logfilesAndKeywords: 'keyword: DPD_INIT_TIMEOUT, WAKEUP_SYNC_FAIL',
    relatedTickets: [
      { relationType: '历史参考单', id: 'DTS2026011400970', title: OFFLINE_DTS_TICKETS[2].title, statusName: '已闭环', flowState: 'FS99' },
    ],
    hasDraft: true,
    canTransition: true,
    transitionDisabledReason: '',
  },

  DTS2018070500731: {
    id: 'DTS2018070500731',
    title: OFFLINE_DTS_TICKETS[1].title,
    flowName: '提单>修改>审核>组织>回归_无线',
    flowState: 'FS00',
    flowStateName: '处理中',
    statusCode: 'DTS009',
    statusName: '开发人员实施修改',
    severity: 'Critical',
    severityName: '致命',
    product: 'RF-DPD-Core',
    version: 'V600R027C10B002',
    creator: '林工 00105104',
    createdAt: '2026-07-05 09:42:11',
    currentHandler: `${PROFILE_NAME} 00100001`,
    remoteUrl: 'https://dts.example.com/ticket/DTS2018070500731',
    pbiId: '264892001',
    detailDesc: '<p>8211 在 BANDB 1L 场景新增 NCGL 参数映射，6229 对称路径未同步，双频单发配置切换时触发增益越界保护。</p>',
    recurrenceCondition: '双频单发 · BANDB 1L · 6229 单板',
    recurrenceType: '必现',
    recurrenceTimes: '10 / 10 次',
    nodeRecords: [
      {
        nodeCode: 'DTS001',
        nodeName: '提单',
        handler: '林工 00105104',
        handledAt: '2026-07-05 09:42:11',
        eventName: 'DTSE0109 · 提交开发人员实施修改',
      },
    ],
    flowLogs: [
      { time: '2026-07-05 09:42:11', fromNode: 'DTS001 提单', toNode: 'DTS009 开发修改', eventName: 'DTSE0109', actor: '林工 00105104', comment: '请核对 6229 与 8211 映射表' },
    ],
    bizLogs: [],
    attachments: [],
    autoLog: '',
    logfilesAndKeywords: 'keyword: NCGL_MAP_MISMATCH',
    relatedTickets: [
      { relationType: '历史参考单', id: 'DTS2026011400970', title: OFFLINE_DTS_TICKETS[2].title, statusName: '已闭环', flowState: 'FS99' },
    ],
    hasDraft: false,
    canTransition: true,
    transitionDisabledReason: '',
  },
}

const DEFAULT_DEMO_DRAFTS: Record<string, DtsDraftData> = {
  DTS2026110300546: {
    source: '远端 DTS 草稿（离线演示样例）',
    updatedAt: '2026-11-04 18:22:10',
    eventNo: 'DTSE0910',
    nodeCode: 'DTS009',
    handler: `${PROFILE_NAME} 00100001`,
    values: {
      sHandlers: '赵工 00106218',
      bIsNoModify: false,
      sReasonAnalysis: '<p>1、引入版本：27B 节能快速唤醒路径重构引入。</p><p>2、根因分析：多载波唤醒后通道 3/4 未重置 DPD 缓存校验位，导致初始化跳过系数重载。</p>',
      _defectCauseCategory: [
        { key: 'uQbiOriginObjectBigClass', value: '00d73ffa-37c1-4c00-8c12-15e33322d8db', label: '软件设计实现' },
        { key: 'uQbiOriginObjectSmallClass', value: '7a69bafe-aece-46ba-ace3-2e85ab8e8471', label: '算法逻辑与边界条件' },
      ],
      _defectType: [
        { key: 'uQbiDefectType', value: '85eb8a18-74ee-4470-8182-2df9a89938ab', label: '算法与功能实现' },
        { key: 'uQbiDefectSubType', value: '20220905A0G000PUTEJ', label: '逻辑计算缺陷' },
        { key: 'uQbiDefectFirstSubType', value: '20220905A0G000PUTEJ', label: '边界/时序分支遗漏' },
      ],
      pseudoUOughtQbiTrigger: [
        { key: 'uOughtQbiActivityBigClassNo', value: '20221101P100005SD4N', label: '开发自验与 DT 门禁' },
        { key: 'uOughtQbiActivitySmallClass', value: '20220905A0G000PUTEJ', label: '边界工况与可靠性回归' },
        { key: 'uOughtQbiTrigger', value: '20220905A0G000PUTEJ', label: '深度休眠/符号关断联合场景' },
      ],
      bIsNetLocation: false,
      GenerateByAI: null,
      bIsSuspectedVUL: null,
      sAchieveDescibe: '<p>1、具体修改点及涉及模块：在 `dpd_wakeup_restore()` 增加全通道缓存状态清零并强制重载系数表。</p><p>2、方案评审与代码检视：已完成组内检视与 DT 回归。</p>',
      sModifyDocument: 'https://codehub.example.com/rf-lab/rf-dpd-core/merge_requests/418\n1、通道配置：不涉及\n2、控制面代码：src/fsm/dpd_wakeup.c',
      sTestSuggest: '1、修改影响平台芯片（细化到芯片）：8211 / 6229\n2、修改影响模块：DPD 控制面\n3、详细测试建议：多载波开启符号关断，连续进退深度休眠 30 轮，校验全通道收敛状态与 ACLR。\n4、问题单是否和测试提单人和 TSE 澄清（尤其 TR5 后）：已与吴工确认回归用例。',
      sTestReport: '<p>1、涉及版本：27B 主线修复。</p><p>2、测试环境：8211 射频测试单板，V600R027C10B008。</p><p>3、结果：连续进退深度休眠 30 轮，全通道均在 25ms 内恢复闭环态，ACLR ≤ -48.5 dBc。</p><p><img src="/202611/dpd-wakeup-ok.png" image-id="img0" devui-editorx-image="true" alt="深度休眠回归波形"></p>',
      sAttachment: OFFLINE_DTS_DETAILS.DTS2026110300546.attachments,
      sHandleSuggest: '定位结论：深度休眠唤醒未清零通道 3/4 DPD 缓存状态。\n处理结果：已补齐唤醒复位逻辑并合入 MR !418。\n提请审核：重点复核多核锁顺序与 DT 回归结果。',
      sSubsystemNo: '1136507719',
      sModuleNo: '1136507783',
      isProductPerceptionChanges: 'NON_CR',
    },
  },
}

function storage(): Storage | null {
  return typeof window !== 'undefined' ? window.localStorage : null
}

function loadStoredDemoDrafts(): Record<string, DtsDraftData> {
  const store = storage()
  if (!store) return {}
  try {
    return JSON.parse(store.getItem(DEMO_DRAFT_KEY) || '{}') as Record<string, DtsDraftData>
  } catch {
    return {}
  }
}

export function getDemoDraft(dtsNo: string): DtsDraftData | null {
  const stored = loadStoredDemoDrafts()
  return stored[dtsNo] ?? DEFAULT_DEMO_DRAFTS[dtsNo] ?? null
}

export function saveDemoDraft(dtsNo: string, eventNo: string, dtsInfo: Record<string, unknown>, handler: string): DtsDraftData {
  const next: DtsDraftData = {
    source: '本地演示草稿（离线模式）',
    updatedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
    eventNo,
    nodeCode: 'DTS009',
    handler,
    values: dtsInfo,
  }
  const store = storage()
  if (store) {
    const stored = loadStoredDemoDrafts()
    stored[dtsNo] = next
    try { store.setItem(DEMO_DRAFT_KEY, JSON.stringify(stored)) } catch { /* quota */ }
  }
  return next
}

export function getOfflineDtsTasks(): Tracked[] {
  return OFFLINE_DTS_TICKETS.map(ticket => {
    const draft = getDemoDraft(ticket.id)
    const isClosed = ticket.flowState === 'FS99' || ticket.flowState === 'FS01'
    return track({
      id: ticket.id,
      type: 'ISS',
      title: ticket.title,
      status: isClosed ? '已闭环' : '进行中',
      domain: ticket.product,
      stageId: ticket.status,
      assignee: isClosed ? (ticket.handler || '陈工') : PROFILE_NAME,
      updatedAt: ticket.statusName,
      repoPath: '',
      sshHost: '',
      linkedPaId: null,
      spec: `${ticket.statusName} · ${ticket.severityName} · ${ticket.version}`,
      targetMetrics: [],
      reviewSnippet: null,
      timeline: [{
        time: ticket.createdAt || '',
        author: 'DTS',
        tag: ticket.statusName,
        content: ticket.title,
      }],
      remoteUrl: ticket.url,
      source: 'dts',
      dtsMeta: {
        dtsBizNo: ticket.id,
        statusCode: ticket.status,
        statusName: ticket.statusName,
        flowState: ticket.flowState,
        flowStateName: ticket.flowStateName,
        severityCode: ticket.severity,
        severityName: ticket.severityName,
        product: ticket.product,
        version: ticket.version,
        handler: ticket.handler,
        creator: ticket.creator,
        createdAt: ticket.createdAt,
        hasDraft: Boolean(draft),
      },
    }, {
      severity: ticket.severityName,
      version: ticket.version,
      priority: ticket.severity === 'Critical' ? 4 : ticket.severity === 'Major' ? 3 : 2,
      unread: ticket.id === 'DTS2026110300546',
    })
  })
}

export function getOfflineDtsDetail(dtsNo: string): DtsTicketDetail | null {
  const detail = OFFLINE_DTS_DETAILS[dtsNo]
  if (!detail) return null
  return { ...detail, hasDraft: Boolean(getDemoDraft(dtsNo)) }
}

export function getOfflineDtsTransitionConfig(dtsNo: string): DtsTransitionConfig | null {
  const detail = getOfflineDtsDetail(dtsNo)
  if (!detail) return null
  const draft = getDemoDraft(dtsNo)
  return {
    id: detail.id,
    title: detail.title,
    flowState: detail.flowState,
    flowStateName: detail.flowStateName,
    currentNodeCode: detail.statusCode,
    currentNodeName: detail.statusName,
    currentHandler: detail.currentHandler,
    canEdit: detail.canTransition,
    readOnlyReason: detail.transitionDisabledReason,
    pbiId: detail.pbiId,
    product: detail.product,
    version: detail.version,
    events: detail.canTransition ? [
      { eventNo: 'DTSE0910', label: 'DTSE0910 · 提交审核人员审核修改', targetNodeNo: 'DTS010', targetNodeName: '审核人员审核修改' },
      { eventNo: 'DTSE0904', label: 'DTSE0904 · 转其他研发人员定位', targetNodeNo: 'DTS004', targetNodeName: '定位分析' },
    ] : [],
    fields: DTS009_FIELDS,
    initialValues: {
      eventNo: 'DTSE0910',
      bIsNoModify: false,
      sSubsystemNo: '1136507719',
      sModuleNo: '1136507783',
      isProductPerceptionChanges: 'NON_CR',
    },
    draft,
    detail,
    isDemo: true,
  }
}
