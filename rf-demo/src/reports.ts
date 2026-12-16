import { design } from './fir.ts'
import { planFor, verdict, type Run } from './runs.ts'
import { analysisReports } from './analysis.ts'
import type { WorkbenchTask } from './data'

export function saveFile(name: string, body: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([body], { type:'text/plain;charset=utf-8' }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

export function report(run: Run, step: number, task?: WorkbenchTask) {
  const { kind, input, fir, dataset } = run
  const title = planFor(run)[step].output
  if (fir) {
    const output = design(fir)!
    const payload = [fir,output.floats,output.fixed,output.response][step]
    return JSON.stringify({ demo:true, parameters:fir, scale:output.scale, data:payload }, null, 2)
  }
  const review = task?.reviewSnippet
  const checks = task?.targetMetrics.map(m => '- ' + m.label + ' ' + m.target).join('\n') || '尚未指定指标'
  const evidence = review ? [review.severity, review.file, review.line, review.summary, review.code].join('\n') : '没有关联代码片段。'
  const gate = verdict(run) || '示例门禁通过'
  const tests = run.taskId === 'ISS-048' ? '47/48 · WAIT_HW_FREEZE 超时用例失败' : '48/48 · 模拟用例通过'
  const diag = dataset === 'pa-case-1' ? '常温右邻道 −47.8 dBc，超过目标 0.2 dB。建议同功率重采，并对比上下邻道积分窗口和时延对齐。' :
    dataset === 'pa-case-2' ? '高温突发前 2 ms 漂移。热记忆和包络状态残留均为待验证假设，建议固定功率对比冷启动和热启动。' :
    dataset === 'pa-case-3' ? '检查双载波功率分配和削峰门限，分别保存 EVM、邻道泄漏和 PAE。' : '输入仅含对比曲线。请补充采样率、频偏、功率和原始 IQ 后复测，当前无法判定根因。'
  const reports = {
    sdd: run.planVersion
      ? [
          checks,
          '方案决策与 Final CP\n1. 优先复用已有机制，闭合共享状态生命周期与防死锁约束。\n2. 明确编码护栏（允许改动文件与不变量）。\n\n验收条目\n' + checks,
          '已在独立开发分支按 Final CP 落地代码变更，保留工作区供本地复核。',
          '已结合需求 AC、Final CP 与真实分支 Diff 输出行为级 DT 用例设计。',
        ]
      : [
          checks,
          '接口与处理步骤\n1. 校验工况、参数和寄存器边界。\n2. 应用候选配置，异常时恢复上一版本。\n3. 对比变更前后指标，验证超时与回滚。\n\n验收条目\n' + checks,
          '模拟变更包括参数校验、配置切换和回归用例。',
          (verdict(run) || '审查完成') + '\n' + evidence,
          'DT 48/48 · 回归 12/12（演示）\n候选目标为 staging，等待发布审批。',
          '模拟推送到 staging 完成，没有写入仓库。',
        ],
    pa: [task?.spec ?? input, dataset?.startsWith('custom') ? '未附 KPI，保留导入曲线供人工检查。' : '已关联优化前后样例，请在 PA 分析台查看原始曲线。',diag],
    review: run.planVersion ? [task?.repoPath ?? input, evidence, (verdict(run) || '审查结束') + '\n' + (review?.summary ?? '无关联代码片段，待人工复核。')] :
      [task?.repoPath ?? input, evidence, tests, gate + '\n' + evidence],
    dt: [task?.repoPath ?? input, tests, gate + '\n' + tests],
    board: ['核对单板、固件与测试条件，然后批准模拟验证。','已模拟装载固件和系数。', run.taskId === 'REQ-012' ? '常温样例 · 左 −48.2 dBc，右 −47.8 dBc，EVM 1.42%。' : '采集流程已演示，无真实读数。', verdict(run) ? gate + '\n缺少收敛时间和其他温度点。' : '未提供实测数据，验收待定。'],
    skill: [task?.spec ?? input, 'Skill 运行流程演示结束。无外部调用。'],
    fir: [],
    cp: [], graphify: [], logs: [],
  }
  const body = run.analysis ? analysisReports(run)[step] : reports[kind][step]
  return [`# ${title} · 模拟产物`, `${run.id}  ${run.taskId}  ${task?.title ?? ''}`, input, body].join('\n\n')
}
