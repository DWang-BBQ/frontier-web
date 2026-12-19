import type { DtsMeta } from './dts/types.ts'

export const PROFILE_NAME = 'kuro';

export type TaskStatus = '待分诊' | '进行中' | '待验证' | '已闭环';
export type TaskType = 'REQ' | 'ISS';

export function linkedWorkLabel(id: string) {
  if (!id) return 'PR / DTS：未关联'
  const kind = /^(ISS-|DTS)/i.test(id) ? 'DTS' : /^(REQ-|PR)/i.test(id) ? 'PR' : 'PR / DTS'
  return `关联 ${kind}：${id}`
}

export type ChartType = 'spectrum' | 'amam' | 'ampm';
export type SeriesKey = 'before' | 'after' | 'sim';

export interface WaveformPoint {
  x: number;
  before: number;
  after: number;
  sim?: number;
}

export interface MetricComparison {
  before: string;
  after: string;
  delta: string;
  positive: boolean;
}

export interface PaDataset {
  id: string;
  name: string;
  description: string;
  linkedTaskId: string | null;
  dataPath: string;
  importedChart?: ChartType;
  metrics: null | {
    aclrLeft: MetricComparison;
    aclrRight: MetricComparison;
    evm: MetricComparison;
    pae: MetricComparison;
  };
  spectrum: WaveformPoint[];
  amam: WaveformPoint[];
  ampm: WaveformPoint[];
}

export interface WorkflowQuickLink {
  label: string;
  cmd?: string;
  docId?: string;
}

export interface WorkflowStage {
  id: string;
  step: string;
  title: string;
  owner: string;
  summary: string;
  inputs: string[];
  outputs: string[];
  checklist: string[];
  quickLinks: WorkflowQuickLink[];
}

export interface TargetMetric {
  label: string;
  target: string;
}

export interface ReviewSnippet {
  file: string;
  line: string;
  severity: 'PASS' | 'WARN' | 'HIGH';
  summary: string;
  code: string;
}

export interface TimelineEntry {
  time: string;
  author: string;
  tag: string;
  content: string;
}

export interface WorkbenchTask {
  id: string;
  type: TaskType;
  title: string;
  status: TaskStatus;
  domain: string;
  stageId: string;
  assignee: string;
  updatedAt: string;
  repoPath: string;
  sshHost: string;
  linkedPaId: string | null;
  spec: string;
  targetMetrics: TargetMetric[];
  reviewSnippet: ReviewSnippet | null;
  timeline: TimelineEntry[];
  remoteUrl?: string;
  source?: 'local' | 'dts';
  dtsMeta?: DtsMeta;
}

// Restore only the previous demo identity. Keep colleagues, agents and free text intact.
export function restoreTaskProfile(task: WorkbenchTask): WorkbenchTask {
  const rename = (name: string) => name === '林工' || name === '当前用户' ? PROFILE_NAME : name;
  return {
    ...task,
    assignee: rename(task.assignee),
    timeline: task.timeline.map(entry => ({ ...entry, author: rename(entry.author) })),
  };
}

export interface SkillRule {
  id: string;
  label: string;
  enabled: boolean;
}

export interface SkillItem {
  id: string;
  name: string;
  version: string;
  category: string;
  enabled: boolean;
  stageId: string;
  stageLabel: string;
  summary: string;
  inputs: string[];
  outputs: string[];
  cliTemplate: string;
  benchmark: {
    status: string;
    score: string;
  };
  rules: SkillRule[];
  skillMd: string;
}

export interface DocSection {
  heading?: string;
  body?: string;
  type?: 'equation' | 'code';
  language?: string;
  content?: string;
  bullets?: string[];
}

export interface DocItem {
  id: string;
  title: string;
  tag: string;
  updatedAt: string;
  author: string;
  summary: string;
  sections: DocSection[];
}

export interface ToastState {
  message: string;
  type: 'info' | 'success';
}

// ============================================================================
// 1. 模拟数据与物理波形生成器 (RF/PA & Embedded SW)
// ============================================================================

function generateSpectrumData(bandwidth: number, shoulderBefore: number, shoulderAfter: number, simOffset = 0.6): WaveformPoint[] {
  // Stylised traces for the demo only. KPI labels come from each sample fixture.
  const half = bandwidth / 2
  return Array.from({length: 781}, (_, i) => {
    const x = (i - 390) / 130
    const a = Math.abs(x)
    const noise = (Math.sin(i * 57.12) + Math.sin(i * 17.1) + Math.sin(11.41 * i) + Math.cos(0.39 * i)) * 0.7
    const level = (shoulder: number, n: number) => {
      const pass = -13.7 + 0.65 * Math.cos(23*x) + 0.35 * Math.sin(x*53)
      const floor = shoulder - 10 * Math.max(0, a-1) ** 1.7 + Math.sin(11*x)*0.55
      const mix = 1 / (1 + Math.exp(-(a - 0.975) * 92))
      return +(pass * (1-mix) + Math.max(-82, floor) * mix + n).toFixed(2)
    }
    return { x: +(x*half).toFixed(2), before: level(shoulderBefore, noise*1.35 + 1.4), after: level(shoulderAfter, noise), sim: level(shoulderAfter - simOffset, 0) }
  })
}

function generateAmAmData(compStartBefore: number, compStartAfter: number): WaveformPoint[] {
  const data: WaveformPoint[] = [];
  for (let pin = -16; pin <= 14; pin += 1) {
    const compBefore = pin > compStartBefore ? Math.pow(pin - compStartBefore, 2) * 0.028 : 0;
    const compAfter = pin > compStartAfter ? Math.pow(pin - compStartAfter, 2) * 0.014 : 0;
    data.push({
      x: pin,
      before: Number((32.4 - compBefore).toFixed(2)),
      after: Number((32.4 - compAfter).toFixed(2)),
      sim: Number((32.4 - compAfter * 0.92).toFixed(2))
    });
  }
  return data;
}

function generateAmPmData(shiftScaleBefore: number, shiftScaleAfter: number): WaveformPoint[] {
  const data: WaveformPoint[] = [];
  for (let pin = -16; pin <= 14; pin += 1) {
    const norm = Math.max(0, (pin + 6) / 20);
    const before = Number((-Math.pow(norm, 2.2) * shiftScaleBefore).toFixed(2));
    const after = Number((-Math.pow(norm, 2.0) * shiftScaleAfter).toFixed(2));
    const sim = Number((after * 0.9).toFixed(2));
    data.push({ x: pin, before, after, sim });
  }
  return data;
}

export const INITIAL_PA_DATASETS: PaDataset[] = [
  {
    id: 'pa-case-1',
    name: 'Case 1: 100MHz 宽带 GaN PA 线性化对比 (REQ-012)',
    description: 'GaN 功放在额定平均输出功率 38dBm、常温 25°C 下 DPD 开启前后实测对比',
    linkedTaskId: 'REQ-012',
    dataPath: '/data/rf_bench/202612/n78_100m_gan_dpd.csv',
    metrics: {
      aclrLeft: { before: '-31.4 dBc', after: '-48.2 dBc', delta: '-16.8 dB', positive: true },
      aclrRight: { before: '-30.9 dBc', after: '-47.8 dBc', delta: '-16.9 dB', positive: true },
      evm: { before: '4.85%', after: '1.42%', delta: '-3.43%', positive: true },
      pae: { before: '41.2%', after: '43.6%', delta: '+2.4%', positive: true }
    },
    spectrum: generateSpectrumData(100, -41.5, -58.2, 0.7),
    amam: generateAmAmData(1, 10),
    ampm: generateAmPmData(14.5, 2.1)
  },
  {
    id: 'pa-case-2',
    name: 'Case 2: 高温突发信号热记忆 ACLR 漂移 (ISS-045)',
    description: '85°C 高温箱突发大占空比前 2ms 邻道抬升，引入包络低通热补偿支路前后对比',
    linkedTaskId: 'ISS-045',
    dataPath: '/data/rf_bench/202612/thermal_2ms_burst_85c.csv',
    metrics: {
      aclrLeft: { before: '-42.1 dBc', after: '-47.5 dBc', delta: '-5.4 dB', positive: true },
      aclrRight: { before: '-41.6 dBc', after: '-47.1 dBc', delta: '-5.5 dB', positive: true },
      evm: { before: '2.31%', after: '1.58%', delta: '-0.73%', positive: true },
      pae: { before: '39.8%', after: '40.4%', delta: '+0.6%', positive: true }
    },
    spectrum: generateSpectrumData(40, -46.5, -55.8, 0.5),
    amam: generateAmAmData(3, 9),
    ampm: generateAmPmData(11.0, 2.8)
  },
  {
    id: 'pa-case-3',
    name: 'Case 3: 多频段 CFR+DPD 联合优化',
    description: '双载波 200MHz 峰值因子削峰至 7.8dB 后联合 GMP 预失真收敛结果',
    linkedTaskId: 'REQ-019',
    dataPath: '/data/rf_bench/202612/dual_band_cfr_dpd.csv',
    metrics: {
      aclrLeft: { before: '-33.0 dBc', after: '-49.1 dBc', delta: '-16.1 dB', positive: true },
      aclrRight: { before: '-32.8 dBc', after: '-48.9 dBc', delta: '-16.1 dB', positive: true },
      evm: { before: '4.12%', after: '1.65%', delta: '-2.47%', positive: true },
      pae: { before: '42.5%', after: '45.1%', delta: '+2.6%', positive: true }
    },
    spectrum: generateSpectrumData(200, -43.0, -59.5, 0.4),
    amam: generateAmAmData(2, 11),
    ampm: generateAmPmData(12.2, 1.9)
  }
];

export const WORKFLOW_STAGES: WorkflowStage[] = [
  {
    id: 'stage-01',
    step: '01',
    title: 'PA 特性采集与建模',
    owner: '射频算法',
    summary: '采集功放在不同偏置、温度与频点下的 AM-AM/AM-PM 特性，提取记忆多项式或 GMP 模型参数。',
    inputs: ['功放实测 IQ 激励与采集数据', '链路增益与温度补偿表'],
    outputs: ['PA 行为级模型 (.mat / .json)', '线性化能力评估报告'],
    checklist: [
      '确认采样率满足 5 倍信号带宽以上（避免频谱混叠）',
      '校验上下行时延对齐精度（误差 < 0.1 采样点）',
      '记录当前测试环境壳温与漏极电压偏置'
    ],
    quickLinks: [
      { label: 'PA 建模脚本仓', cmd: 'vscode://vscode-remote/ssh-remote+dev@rf-lab-01/workspace/pa_modeling' },
      { label: '仪表采集参数规范', docId: 'doc-bench-checklist' }
    ]
  },
  {
    id: 'stage-02',
    step: '02',
    title: 'DPD/CFR 仿真与定点化',
    owner: '射频算法',
    summary: '验证削峰与数字预失真收敛性，完成浮点转定点位宽评估与硬件加速核资源预算。',
    inputs: ['PA 行为级模型', '目标 ACLR / EVM 指标规格'],
    outputs: ['定点化算法规格书 (Spec)', '硬件寄存器配置映射表'],
    checklist: [
      'PAPR 抑制后 EVM 恶化不超过规格余量',
      '定点乘法器位宽溢出仿真通过（10^6 样本无饱和）',
      '输出不同温度档位的系数初始值表'
    ],
    quickLinks: [
      { label: 'GMP 仿真工程', cmd: 'vscode://vscode-remote/ssh-remote+dev@rf-lab-01/workspace/dpd_sim' },
      { label: 'GMP 模型公式说明', docId: 'doc-gmp-model' }
    ]
  },
  {
    id: 'stage-03',
    step: '03',
    title: '嵌入式状态机与驱动开发',
    owner: '嵌入式软件',
    summary: '实现算法硬件加速核驱动、中断响应、自适应迭代状态机及过载保护逻辑。',
    inputs: ['定点化算法规格书', 'ASIC 寄存器手册'],
    outputs: ['C/C++ 驱动与控制源码', '状态机流转设计文档'],
    checklist: [
      '异常功率过载（Overdrive）保护响应时间满足硬件安全阈值',
      '多核共享内存与邮箱通信加锁无竞态',
      '状态机所有异常分支均有超时回退（Fallback）机制'
    ],
    quickLinks: [
      { label: '嵌入式主线代码仓', cmd: 'vscode://vscode-remote/ssh-remote+dev@rf-lab-01/workspace/rf_dpd_core' },
      { label: '状态机编码规范', docId: 'doc-fsm-rules' }
    ]
  },
  {
    id: 'stage-04',
    step: '04',
    title: '自动化 Review 与质量门禁',
    owner: '嵌入式软件',
    summary: '合入前自动执行静态分析、架构规则检查与 Agent 语义级代码审查，拦截高频缺陷。',
    inputs: ['Merge Request 变更集', '模块架构约束规则'],
    outputs: ['门禁检查报告', '自动化回归测试结果'],
    checklist: [
      '零高危内存越界、空指针及未初始化寄存器读写',
      '状态机跳转表与设计文档保持一致',
      '核心控制路径单元测试覆盖率达标'
    ],
    quickLinks: [
      { label: '打开门禁脚本目录', cmd: 'vscode://vscode-remote/ssh-remote+dev@rf-lab-01/workspace/ci_gates' },
      { label: 'Review 门禁规范', docId: 'doc-fsm-rules' }
    ]
  },
  {
    id: 'stage-05',
    step: '05',
    title: '单板实测与闭环回归',
    owner: '联合验证',
    summary: '在真实射频单板上验证算法收敛速度、高低温稳定性与整机频谱指标，数据归档闭环。',
    inputs: ['合入后固件镜像', '单板自动化测试用例'],
    outputs: ['ACLR / EVM / PAE 实测报表', '版本发布基线'],
    checklist: [
      '冷启动至 DPD 收敛时间 < 50ms',
      '高低温循环测试无发散或邻道杂散抬升',
      '实测频谱数据归档至 PA 分析台并关联任务'
    ],
    quickLinks: [
      { label: '单板 SSH 调试环境', cmd: 'ssh lab@192.168.10.42 -t "cd /opt/rf_bench && bash"' },
      { label: '热记忆复盘案例', docId: 'doc-thermal-case' }
    ]
  }
];

export const INITIAL_TASKS: WorkbenchTask[] = [
  {
    id: 'REQ-012',
    type: 'REQ',
    title: '100MHz 宽带 GaN PA 线性化指标达标（ACLR < -48dBc）',
    status: '待验证',
    domain: '射频算法',
    stageId: 'stage-05',
    assignee: PROFILE_NAME,
    updatedAt: '10 分钟前',
    repoPath: '/workspace/rf_dpd_core',
    sshHost: 'dev@rf-lab-01',
    linkedPaId: 'pa-case-1',
    spec: '针对 n78 频段 100MHz 宽带信号，在平均输出功率 38dBm 工况下完成 GMP 预失真定点部署，确保常温及高低温下邻道泄漏与 EVM 满足整机规格。',
    targetMetrics: [
      { label: 'ACLR (左/右)', target: '< -48.0 dBc' },
      { label: 'EVM', target: '< 1.50%' },
      { label: '收敛时间', target: '< 50 ms' }
    ],
    reviewSnippet: {
      file: 'src/dpd/dpd_lut_update.c',
      line: 'L142 - L156',
      severity: 'PASS',
      summary: 'AI Review 已通过：系数乒乓切换已加原子锁，定点截位无溢出风险。',
      code: `// L142: 系数双缓冲安全切换 (只读审查片段)
int dpd_commit_lut_bank(uint8_t next_bank) {
    if (next_bank >= DPD_MAX_BANKS) return -EINVAL;
    reg_write(DPD_CTRL_BANK_SEL, next_bank & 0x01);
    return wait_hw_ack(DPD_ACK_TIMEOUT_US); // 已包含 500us 超时回退
}`
    },
    timeline: [
      { time: '今天 14:20', author: PROFILE_NAME, tag: '单板实测', content: '已完成常温 25°C 单板实测，左邻道 -48.2 dBc，右邻道 -47.8 dBc，右侧超标 0.2 dB，波形已挂载至 PA 分析台 Case 1。' },
      { time: '昨天 18:05', author: 'ai-code-review', tag: 'Skill 回填', content: 'MR #218 静态与语义检查通过，未发现寄存器竞态或位宽溢出风险。' }
    ]
  },
  {
    id: 'ISS-045',
    type: 'ISS',
    title: '85°C 高温突发大占空比前 2ms ACLR 短期漂移 3.5dB',
    status: '进行中',
    domain: '射频算法',
    stageId: 'stage-02',
    assignee: '陈工',
    updatedAt: '35 分钟前',
    repoPath: '/workspace/dpd_sim',
    sshHost: 'dev@rf-lab-01',
    linkedPaId: 'pa-case-2',
    spec: '高温箱 85°C 条件下，突发信号开启前 2ms 内左右邻道 ACLR 从 -47.5dBc 恶化至 -42.1dBc，2ms 后逐步恢复。怀疑为 GaN 沟道热记忆效应未纳入静态 LUT。',
    targetMetrics: [
      { label: '前 2ms ACLR', target: '< -46.5 dBc' },
      { label: '热支路时间常数', target: 'τ ≈ 1.5 ms' }
    ],
    reviewSnippet: {
      file: 'src/dpd/thermal_comp.c',
      line: 'L68 - L79',
      severity: 'WARN',
      summary: '检测到潜在风险：包络低通滤波器状态变量在突发静音期未清零，可能导致下次突发初始偏移。',
      code: `// L68: 热记忆包络滤波支路 (Agent Review 拦截提示)
static int32_t env_lpf_state; // [WARN] 突发帧间隙需复位或按衰减系数衰减
int32_t update_thermal_env(int32_t inst_pwr) {
    env_lpf_state += (inst_pwr - env_lpf_state) >> THERMAL_ALPHA_SHIFT;
    return env_lpf_state;
}`
    },
    timeline: [
      { time: '今天 16:10', author: '陈工', tag: '波形分析', content: '已上传 85°C 实测异常波形至 Case 2，引入 τ=1.5ms 低通支路后仿真可改善 5.4dB。' },
      { time: '昨天 11:30', author: '周工', tag: '问题建单', content: '高低温回归测试复现，已锁定 85°C 突发工况。' }
    ]
  },
  {
    id: 'ISS-048',
    type: 'ISS',
    title: 'DPD 自适应状态机在硬件 Overdrive 中断后偶发死锁',
    status: '进行中',
    domain: '嵌入式软件',
    stageId: 'stage-04',
    assignee: '周工',
    updatedAt: '2 小时前',
    repoPath: '/workspace/rf_dpd_core',
    sshHost: 'dev@rf-lab-01',
    linkedPaId: null,
    spec: '压力测试中连续触发功率过载中断时，状态机停留在 WAIT_HW_FREEZE 状态无法回到 IDLE，导致后续迭代停止。',
    targetMetrics: [
      { label: '异常恢复耗时', target: '< 5 ms' },
      { label: '压测连续通过', target: '10,000 次无死锁' }
    ],
    reviewSnippet: {
      file: 'src/fsm/dpd_fsm.c',
      line: 'L210 - L224',
      severity: 'HIGH',
      summary: '高危状态机缺陷：WAIT_HW_FREEZE 分支缺少 EV_TIMEOUT 处理，硬件中断丢失时将永久挂起。',
      code: `// L210: 状态机事件分发 (fsm-spec-checker 拦截)
case STATE_WAIT_HW_FREEZE:
    if (event == EV_HW_FROZEN) {
        fsm_transition(STATE_FALLBACK_BYPASS);
    }
    // [HIGH] 缺失 EV_TIMEOUT 超时保护分支，建议强制回退至 BYPASS
    break;`
    },
    timeline: [
      { time: '今天 13:45', author: 'fsm-spec-checker', tag: 'Skill 回填', content: '扫描 dpd_fsm.c 发现 1 处缺失超时分支（L210），已生成修复建议。' }
    ]
  },
  {
    id: 'REQ-019',
    type: 'REQ',
    title: '双载波 200MHz CFR+DPD 联合削峰与参数自适应',
    status: '待分诊',
    domain: '射频算法',
    stageId: 'stage-01',
    assignee: PROFILE_NAME,
    updatedAt: '昨天',
    repoPath: '/workspace/pa_modeling',
    sshHost: 'dev@rf-lab-01',
    linkedPaId: 'pa-case-3',
    spec: '支持双载波 200MHz 场景下 CFR 削峰门限随功率动态调整，降低功放峰值压力并提升整机 PAE 2% 以上。',
    targetMetrics: [
      { label: '目标 PAPR', target: '≤ 7.8 dB' },
      { label: 'PAE 提升', target: '> +2.0%' }
    ],
    reviewSnippet: null,
    timeline: [
      { time: '昨天 09:15', author: PROFILE_NAME, tag: '需求创建', content: '已完成前期双载波实测数据摸底，挂载为 Case 3。' }
    ]
  },
  {
    id: 'REQ-009',
    type: 'REQ',
    title: 'ASIC 寄存器配置表自动生成脚本与 CI 校验接入',
    status: '已闭环',
    domain: '嵌入式软件',
    stageId: 'stage-03',
    assignee: '周工',
    updatedAt: '3 天前',
    repoPath: '/workspace/rf_dpd_core',
    sshHost: 'dev@rf-lab-01',
    linkedPaId: null,
    spec: '消除算法组 Excel 寄存器表手工抄录到 C 头文件的错误，改为 JSON 单一数据源自动生成并纳入 CI 门禁。',
    targetMetrics: [
      { label: '手工抄录误差', target: '0 次' },
      { label: '生成耗时', target: '< 2 s' }
    ],
    reviewSnippet: null,
    timeline: [
      { time: '3 天前', author: '周工', tag: '已闭环', content: '脚本已合入主线并完成两次迭代验证，状态置为已闭环。' }
    ]
  }
];

export const INITIAL_SKILLS: SkillItem[] = [
  {
    id: 'skill-code-review',
    name: 'ai-code-review',
    version: 'v1.0.3',
    category: 'Agent Skill',
    enabled: true,
    stageId: 'stage-04',
    stageLabel: '阶段04 · 质量门禁',
    summary: '针对嵌入式 C/C++ 驱动与射频控制代码执行语义级审查，重点拦截寄存器竞态、定点溢出与内存隐患。',
    inputs: ['MR Diff / 本地 Git 变更集', '模块路径与任务约束 (Task ID)'],
    outputs: ['结构化 JSON 审查报告', '行级风险代码片段与修复建议'],
    cliTemplate: 'agent-cli run --skill ai-code-review --task {{TASK_ID}} --repo {{REPO_PATH}} --strict',
    benchmark: { status: 'PASS', score: '96.4% 检出率 (28/29 基准 Case)' },
    rules: [
      { id: 'r1', label: '检查硬件寄存器读写超时保护', enabled: true },
      { id: 'r2', label: '检查定点乘法器位宽溢出与饱和截位', enabled: true },
      { id: 'r3', label: '检查多核共享内存原子锁完整性', enabled: true }
    ],
    skillMd: `# ai-code-review (v1.0.3)
## 适用场景
嵌入式射频驱动、DPD 加速核控制代码的合入前自动审查。

## 触发约束
- 仅分析变更文件及直接调用栈
- 发现 HIGH 级别缺陷时返回非零退出码阻断门禁`
  },
  {
    id: 'skill-fsm-checker',
    name: 'fsm-spec-checker',
    version: 'v0.9.2',
    category: 'Agent Skill',
    enabled: true,
    stageId: 'stage-04',
    stageLabel: '阶段04 · 质量门禁',
    summary: '校验嵌入式控制状态机 C 代码与设计规格的一致性，自动检测缺失的超时分支与不可达状态。',
    inputs: ['状态机源码路径 (*_fsm.c)', '状态跳转约束表'],
    outputs: ['状态机死锁/漏分支清单', 'Mermaid 状态流转校验图'],
    cliTemplate: 'agent-cli run --skill fsm-spec-checker --task {{TASK_ID}} --path {{REPO_PATH}}/src/fsm',
    benchmark: { status: 'PASS', score: '100% 死锁拦截 (14/14 基准 Case)' },
    rules: [
      { id: 'f1', label: '强制所有 WAIT_* 状态包含 EV_TIMEOUT 分支', enabled: true },
      { id: 'f2', label: '禁止在中断上下文直接执行阻塞等待', enabled: true }
    ],
    skillMd: `# fsm-spec-checker (v0.9.2)
## 核心规则
自动提取 switch-case 状态迁移图，验证任意异常事件均可安全回退至 IDLE 或 BYPASS。`
  },
  {
    id: 'skill-req-spec',
    name: 'req-to-spec-agent',
    version: 'v1.1.0',
    category: 'Agent Skill',
    enabled: true,
    stageId: 'stage-02',
    stageLabel: '阶段02 · 仿真与定点化',
    summary: '根据需求指标目标（ACLR/EVM/带宽）自动生成结构化算法 Spec 模板与定点化评估 Checklist。',
    inputs: ['需求卡片 ID 与目标指标', '历史相似频段参考文档'],
    outputs: ['Markdown 算法规格书草稿', '硬件资源预算初表'],
    cliTemplate: 'agent-cli run --skill req-to-spec-agent --task {{TASK_ID}} --out ./docs/spec_{{TASK_ID}}.md',
    benchmark: { status: 'PASS', score: '人工采纳率 91%' },
    rules: [
      { id: 's1', label: '自动关联历史同频段 PA 建模基线', enabled: true },
      { id: 's2', label: '附带位宽评估与寄存器映射占位表', enabled: true }
    ],
    skillMd: `# req-to-spec-agent (v1.1.0)
## 作用
将非结构化需求描述转化为可直接喂给下游编码与仿真环节的标准工程契约。`
  },
  {
    id: 'skill-pa-parser',
    name: 'pa-aclr-csv-parser',
    version: 'v1.2.1',
    category: 'PA 计算插件',
    enabled: true,
    stageId: 'stage-01',
    stageLabel: '阶段01 · PA 采集与建模',
    summary: '解析频谱仪与 MATLAB 导出的多格式 CSV/TXT 波形数据，自动计算 ACLR、EVM 差值并输出看图格式。',
    inputs: ['原始仪表导出文件 (.csv / .txt)', '主信道带宽配置'],
    outputs: ['标准化看图 JSON', 'KPI 改善量摘要'],
    cliTemplate: 'python3 tools/pa_parser.py --input {{PA_DATA}} --task {{TASK_ID}} --export json',
    benchmark: { status: 'PASS', score: '与仪表读数误差 < 0.05 dB' },
    rules: [
      { id: 'p1', label: '自动识别并跳过仪表文件头元数据行', enabled: true },
      { id: 'p2', label: '启用 5 阶滑动平均平滑底噪显示', enabled: false }
    ],
    skillMd: `# pa-aclr-csv-parser (v1.2.1)
## 支持格式
标准三列 CSV (x, before, after) 及常见频谱仪 Trace 导出文件。`
  },
  {
    id: 'skill-thermal-diag',
    name: 'thermal-drift-diagnoser',
    version: 'v0.8.5',
    category: 'PA 计算插件',
    enabled: false,
    stageId: 'stage-05',
    stageLabel: '阶段05 · 单板实测回归',
    summary: '针对突发信号前几毫秒的瞬态 ACLR 抬升波形，拟合热时间常数 τ 并给出低通补偿支路初值建议。',
    inputs: ['时域分段频谱数据', '壳温与占空比参数'],
    outputs: ['热时间常数拟合报告', '补偿支路系数初值'],
    cliTemplate: 'python3 tools/thermal_diag.py --data {{PA_DATA}} --task {{TASK_ID}}',
    benchmark: { status: 'BETA', score: '内测中 (GaN 器件验证通过)' },
    rules: [
      { id: 't1', label: '双指数热时间常数拟合', enabled: true }
    ],
    skillMd: `# thermal-drift-diagnoser (v0.8.5)
## 状态
实验性插件，用于辅助定位 GaN 功放毫秒级热记忆效应。`
  },
  {
    id: 'skill-ssh-launcher',
    name: 'ssh-vscode-launcher',
    version: 'v1.0.0',
    category: '环境连接器',
    enabled: true,
    stageId: 'stage-03',
    stageLabel: '阶段03 · 嵌入式开发',
    summary: '将任务卡片中的代码路径与开发机地址拼装为 VS Code Remote-SSH 协议链接，一键直达编码环境。',
    inputs: ['开发机 SSH Host', '远端代码仓库绝对路径'],
    outputs: ['vscode://vscode-remote/ssh-remote+... URI'],
    cliTemplate: 'vscode://vscode-remote/ssh-remote+{{SSH_HOST}}{{REPO_PATH}}',
    benchmark: { status: 'PASS', score: '支持 macOS / Windows / Linux' },
    rules: [
      { id: 'l1', label: '默认复用本地 ~/.ssh/config 主机别名', enabled: true }
    ],
    skillMd: `# ssh-vscode-launcher (v1.0.0)
## 使用前提
本地需安装 VS Code 及 Remote - SSH 扩展，并配置好免密登录。`
  }
];

export const DOCS_LIST: DocItem[] = [
  {
    id: 'doc-gmp-model',
    title: '广义记忆多项式（GMP）PA 行为模型公式与定点化说明',
    tag: 'DPD 算法',
    updatedAt: '2026-12-10',
    author: PROFILE_NAME,
    summary: '涵盖 GMP 离散时间基带公式、超前/滞后交叉项选取原则及硬件 LUT 索引优化建议。',
    sections: [
      {
        heading: '1. 离散时间基带模型',
        body: '为了同时刻画宽带 GaN 功放的强非线性与电/热记忆效应，主线算法采用广义记忆多项式（GMP），在传统记忆多项式基础上引入包络超前与滞后交叉项：'
      },
      {
        type: 'equation',
        content: 'y(n) = Σ_{k=0}^{Ka-1} Σ_{l=0}^{La-1} a_{kl} · x(n-l) · |x(n-l)|^k\n     + Σ_{k=1}^{Kb} Σ_{l=0}^{Lb-1} Σ_{m=1}^{Mb} b_{klm} · x(n-l) · |x(n-l-m)|^k'
      },
      {
        heading: '2. 工程定点化关键约束',
        bullets: [
          '包络模值查找表（LUT）建议按 |x|² 平方域索引，彻底避免硬件实时开方运算。',
          'RLS 自适应系数更新遗忘因子 λ 典型取值为 0.992 ~ 0.998，需在收敛速度与稳态抖动间折中。',
          '定点乘法器中间累加位宽需预留至少 4 bit 保护位，防止高 PAPR 峰值样本发生饱和截断。'
        ]
      }
    ]
  },
  {
    id: 'doc-thermal-case',
    title: 'GaN 功放热记忆效应导致 ACLR 短期漂移复盘（ISS-045）',
    tag: '经典复盘',
    updatedAt: '2026-12-12',
    author: '陈工',
    summary: '记录 85°C 高温突发大占空比信号前 2ms ACLR 恶化 3.5dB 的排查过程与硬件补偿方案。',
    sections: [
      {
        heading: '1. 问题现象与复现条件',
        body: '在 85°C 高温箱单板回归测试中，突发大占空比信号发射的前 2ms 内，左右邻道泄漏比（ACLR）从 -47.5 dBc 恶化至 -42.1 dBc，随后随沟道温度稳定逐步恢复。'
      },
      {
        heading: '2. 根因定位',
        bullets: [
          'GaN 器件沟道温升时间常数处于毫秒级（τ ≈ 1.5ms），远大于常规基带记忆深度（纳秒级）。',
          '静态查找表仅跟踪瞬时包络，无法感知突发开启瞬间的瞬态热阻变化。'
        ]
      },
      {
        heading: '3. 解决对策与验证结论',
        body: '在硬件加速核前增加一阶包络低通滤波支路（时间常数 τ ≈ 1.5ms）参与预失真增益补偿。实测前 2ms ACLR 改善 5.4 dB，已归档至 PA 分析台 Case 2。'
      }
    ]
  },
  {
    id: 'doc-fsm-rules',
    title: '嵌入式控制状态机编码与自动化 Review 门禁规范',
    tag: '嵌入式规范',
    updatedAt: '2026-12-08',
    author: '周工',
    summary: '明确 DPD 自适应控制状态机的异常处理、硬件超时保护及 ai-code-review 门禁红线。',
    sections: [
      {
        heading: '1. 状态机门禁红线',
        bullets: [
          '禁止隐式状态跳转：所有状态迁移必须通过统一事件分发函数处理，便于静态扫描。',
          '硬件轮询必须带超时：等待硬件中断或寄存器状态位时，必须设置明确上限并触发安全回退（Fallback）。',
          '系数切换必须使用双缓冲乒乓机制，禁止在数据通路工作时直接覆写生效中的 LUT。'
        ]
      },
      {
        heading: '2. 推荐写法模板（带超时与回退）',
        type: 'code',
        language: 'c',
        content: `/* 推荐写法：带超时与异常回退的硬件状态轮询 */
int wait_hw_ready(uint32_t timeout_us) {
    while (timeout_us--) {
        if (REG_READ(HW_STATUS_ADDR) & READY_MASK) {
            return 0;
        }
        udelay(1);
    }
    trigger_safe_fallback(); // 强制切回直通旁路，保护功放
    return -ETIMEDOUT;
}`
      }
    ]
  },
  {
    id: 'doc-bench-checklist',
    title: '单板实测 PA 数据采集与上下行时延对齐 Checklist',
    tag: 'PA 分析',
    updatedAt: '2026-12-01',
    author: PROFILE_NAME,
    summary: '确保每次单板采集数据干净可用、避免因时延错位或采样混叠导致建模失效的标准操作单。',
    sections: [
      {
        heading: '采集前必查 4 项',
        bullets: [
          '反馈通道（FB）采样率需大于 5 倍信号带宽（100MHz 信号至少使用 491.52Msps 以上）。',
          '互相关粗对齐 + 分数倍时延精对齐后，确认残余时延误差 < 0.1 个采样点。',
          '检查 ADC 反馈通道输入功率回退至满量程以下 6~9 dB，避免采集链路自身削波。',
          '导出 CSV 时保留三列标准格式（频偏/输入功率, 优化前, 优化后），可直接拖入工作台 PA 分析台。'
        ]
      }
    ]
  }
];

// ============================================================================
// 2. 辅助样式与小组件
// ============================================================================

export const STATUS_META: Record<TaskStatus, { dot: string; badge: string }> = {
  '待分诊': { dot: 'bg-slate-400', badge: 'bg-slate-100 text-slate-700 border-slate-200' },
  '进行中': { dot: 'bg-blue-600', badge: 'bg-blue-50 text-blue-700 border-blue-200' },
  '待验证': { dot: 'bg-amber-500', badge: 'bg-amber-50 text-amber-700 border-amber-200' },
  '已闭环': { dot: 'bg-emerald-500', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
};

export const ALL_STATUSES: TaskStatus[] = ['待分诊', '进行中', '待验证', '已闭环'];
