import { AudioLines, CircuitBoard, CodeXml, FileCheck2, FileSearch, GitFork, Radio, ScanLine, ShieldCheck, Sparkles } from 'lucide-react'
import type { Flow } from './runs'

export const icons = {
  sdd: CodeXml, fir: AudioLines, pa: Radio, cp: ScanLine, review: FileCheck2, dt: ShieldCheck,
  graphify: GitFork, board: CircuitBoard, logs: FileSearch, skill: Sparkles,
}

export const descriptions: Record<Flow, string> = {
  sdd: '拆解需求规格、详细设计、分支代码变更与 DT 行为用例',
  fir: '设计、分析与验收 FIR / IIR 浮点数字滤波器',
  pa: '对比 PA 曲线，定位 DPD 异常',
  cp: 'LMBA 双路输入 · 对比供方数据中的幅度与相位关系',
  review: '检视 CodeHub MR，对比行为变化，逐条讨论修改方案',
  dt: '选择版本与用例范围，查看测试结果和门禁结论',
  graphify: '查看代码架构，沿调用关系探索上下游模块',
  board: '选择单板与固件，模拟验证射频用例',
  logs: '筛选射频 UT 的运行事件，回看异常上下文',
  skill: '从 PR 或 DTS 详情中选择已启用的 Skill',
}
