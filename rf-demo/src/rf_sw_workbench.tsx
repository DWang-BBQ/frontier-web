import { useState, useRef, type ChangeEvent, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import {
  Activity,
  Plus,
  X,
  CheckSquare,
  Square,
  Cpu,
  Copy,
  ExternalLink,
  Upload,
  Download,

  ChevronDown,
  FileCode2,
  Play,
  Sparkles,
  FileInput,
  FileOutput,
  ArrowUpRight,
  Send
} from 'lucide-react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip
} from 'recharts';

import {
  STATUS_META, ALL_STATUSES, type TaskStatus, type TaskType, type WaveformPoint,
  type ChartType, type SeriesKey, type WorkflowStage,
  type SkillItem, type WorkbenchTask, type TimelineEntry, type PaDataset, type DocItem, type ToastState
} from './data';
import type { Run } from './runs';
import { stateLabel } from './runs';

function StatusDot({ status }: { status: TaskStatus }) {
  const meta = STATUS_META[status] || STATUS_META['待分诊'];
  return <span className={`inline-block w-2 h-2 rounded-full shrink-0 ${meta.dot}`} />;
}

// ============================================================================
// 3. 主应用组件
// ============================================================================

interface WorkflowModuleProps {
  stages: WorkflowStage[];
  selectedStageId: string;
  setSelectedStageId: (id: string) => void;
  tasks: WorkbenchTask[];
  skills: SkillItem[];
  checkedChecklist: Record<string, boolean>;
  onToggleChecklist: (key: string) => void;
  onOpenTask: (taskId: string) => void;
  onOpenSkill: (skillId: string) => void;
  onJumpDoc: (docId: string) => void;
  onTriggerLink: (cmd: string) => void;
}

export function WorkflowModule({
  stages,
  selectedStageId,
  setSelectedStageId,
  tasks,
  skills,
  checkedChecklist,
  onToggleChecklist,
  onOpenTask,
  onOpenSkill,
  onJumpDoc,
  onTriggerLink
}: WorkflowModuleProps) {
  const currentStage = stages.find((s) => s.id === selectedStageId) || stages[0];
  const stageTasks = tasks.filter((t) => t.stageId === currentStage.id);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="wb-section-title">流程指引</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            射频算法建模、定点仿真与嵌入式开发门禁的端到端协同视图
          </p>
        </div>
        <div className="text-xs text-slate-500 font-mono">
          进行中事项: {tasks.filter((t) => t.status !== '已闭环').length} · 已启用 Skills:{' '}
          {skills.filter((s) => s.enabled).length}
        </div>
      </div>

      {/* 顶部 5 阶段横向流程卡片 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
        {stages.map((stage) => {
          const isActive = stage.id === currentStage.id;
          const activeCount = tasks.filter(
            (t) => t.stageId === stage.id && t.status !== '已闭环'
          ).length;
          const mountedSkills = skills.filter((s) => s.stageId === stage.id && s.enabled);

          return (
            <div
              key={stage.id}
              onClick={() => setSelectedStageId(stage.id)}
              className={`cursor-pointer rounded-xl p-3.5 border transition-colors flex flex-col justify-between bg-white ${
                isActive
                  ? 'border-[#2563EB] ring-1 ring-[#2563EB]'
                  : 'border-[#E2E8F0] hover:border-slate-300'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`font-mono text-xs font-semibold ${
                      isActive ? 'text-[#2563EB]' : 'text-slate-400'
                    }`}
                  >
                    {stage.step}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                      {stage.owner}
                    </span>
                    {activeCount > 0 && (
                      <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-blue-50 text-[#2563EB] font-medium">
                        {activeCount}
                      </span>
                    )}
                  </div>
                </div>
                <div className="mt-2 text-sm font-medium text-slate-900 leading-snug">
                  {stage.title}
                </div>
              </div>

              {/* 动态同步已挂载并启用的 Skills */}
              <div className="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap gap-1 min-h-[26px]">
                {mountedSkills.length > 0 ? (
                  mountedSkills.map((sk) => (
                    <button
                      key={sk.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenSkill(sk.id);
                      }}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-50 border border-[#E2E8F0] hover:border-blue-300 text-[10px] font-mono text-slate-600"
                      title="点击查看 Skill 契约"
                    >
                      <Cpu className="w-2.5 h-2.5 text-[#2563EB]" />
                      {sk.name}
                    </button>
                  ))
                ) : (
                  <span className="text-[11px] text-slate-400">暂无启用 Skill</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* 下半区：左右两栏阶段详情 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* 左栏：规范、输入输出、Checklist 与快捷入口 */}
        <div className="lg:col-span-7 bg-white rounded-xl border border-[#E2E8F0] p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-semibold text-[#2563EB] bg-blue-50 px-2 py-0.5 rounded">
                  STAGE {currentStage.step}
                </span>
                <h2 className="text-base font-semibold text-slate-900">{currentStage.title}</h2>
              </div>
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">{currentStage.summary}</p>
            </div>

            <div className="flex flex-wrap gap-2">
              {currentStage.quickLinks.map((link) => (
                <button
                  key={link.label}
                  onClick={() =>
                    link.docId ? onJumpDoc(link.docId) : link.cmd && onTriggerLink(link.cmd)
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-[#E2E8F0] rounded-lg hover:bg-slate-100"
                >
                  {link.label}
                  <ArrowUpRight className="w-3.5 h-3.5 text-slate-400" />
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-2">
                <FileInput className="w-3.5 h-3.5 text-slate-500" />
                阶段输入物
              </div>
              <ul className="space-y-1 text-xs text-slate-600">
                {currentStage.inputs.map((item) => (
                  <li key={item}>• {item}</li>
                ))}
              </ul>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-2">
                <FileOutput className="w-3.5 h-3.5 text-[#2563EB]" />
                阶段交付物
              </div>
              <ul className="space-y-1 text-xs text-slate-600">
                {currentStage.outputs.map((item) => (
                  <li key={item}>• {item}</li>
                ))}
              </ul>
            </div>
          </div>

          {/* 交互式日常自检 Checklist */}
          <div>
            <div className="text-xs font-semibold text-slate-700 mb-2.5">
              阶段自检清单（Checklist）
            </div>
            <div className="space-y-2">
              {currentStage.checklist.map((item, idx) => {
                const key = `${currentStage.id}-${idx}`;
                const checked = !!checkedChecklist[key];
                return (
                  <div
                    key={key}
                    onClick={() => onToggleChecklist(key)}
                    className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer transition-colors ${
                      checked
                        ? 'bg-slate-50 border-[#E2E8F0] text-slate-400 line-through'
                        : 'bg-white border-[#E2E8F0] hover:border-blue-300 text-slate-800'
                    }`}
                  >
                    {checked ? (
                      <CheckSquare className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
                    ) : (
                      <Square className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    )}
                    <span className="text-xs leading-relaxed">{item}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* 右栏：当前阶段关联的需求与问题 */}
        <div className="lg:col-span-5 bg-white rounded-xl border border-[#E2E8F0] p-5 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-semibold text-slate-700">
              本阶段关联的需求与问题 ({stageTasks.length})
            </h3>
            <span className="text-[11px] text-slate-400">点击卡片拉出详情抽屉</span>
          </div>

          {stageTasks.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center py-10 text-xs text-slate-400 border border-dashed border-[#E2E8F0] rounded-lg">
              当前阶段暂无待推进事项
            </div>
          ) : (
            <div className="space-y-2.5">
              {stageTasks.map((t) => (
                <div
                  key={t.id}
                  role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") onOpenTask(t.id); }} onClick={() => onOpenTask(t.id)}
                  className="p-3 rounded-lg border border-[#E2E8F0] hover:border-[#2563EB] bg-white cursor-pointer transition-colors space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <StatusDot status={t.status} />
                      <span className="font-mono text-xs font-medium text-slate-500">{t.id}</span>
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded border ${
                          t.type === 'ISS'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : 'bg-blue-50 text-blue-700 border-blue-200'
                        }`}
                      >
                        {t.type === 'ISS' ? '问题' : '需求'}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-400">{t.status}</span>
                  </div>
                  <div className="text-sm font-medium text-slate-900 leading-snug">{t.title}</div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500">
                    <span className="flex items-center gap-2">
                      <span>{t.assignee}</span>
                      {t.linkedPaId && (
                        <span className="inline-flex items-center gap-1 text-[#2563EB]">
                          <Activity className="w-3 h-3" />
                          已挂 PA 波形
                        </span>
                      )}
                    </span>
                    <span>{t.updatedAt}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// 右侧详情抽屉：任务调度与闭环 (46% 宽度)
// ============================================================================

interface TaskDetailDrawerProps {
  runs: Run[];
  onOpenRun: (id: string) => void;
  onStart: (skill?: SkillItem) => void;
  remote: boolean;
  task: WorkbenchTask;
  enabledSkills: SkillItem[];
  paDataset: PaDataset | null;
  onClose: () => void;
  onStatusChange: (status: TaskStatus) => void;
  onAppendTimeline: (entry: TimelineEntry) => void;
  onJumpPa: (paId: string) => void;
  onCopy: (text: string, successMsg?: string) => void;
}

export function TaskDetailDrawer({
  runs, onOpenRun, onStart, remote,
  task,
  enabledSkills,
  paDataset,
  onClose,
  onStatusChange,
  onAppendTimeline,
  onJumpPa,
  onCopy
}: TaskDetailDrawerProps) {
  const [selectedEnv, setSelectedEnv] = useState<'ssh' | 'local'>(remote ? 'ssh' : 'local'); // ssh | local
  const [skillMenuOpen, setSkillMenuOpen] = useState(false);
  const [activeSkillRun, setActiveSkillRun] = useState<SkillItem | null>(null);
  const [commentText, setCommentText] = useState('');

  const ideUri =
    selectedEnv === 'ssh'
      ? `vscode://vscode-remote/ssh-remote+${task.sshHost}${task.repoPath}`
      : `vscode://file/D:${task.repoPath}`;

  const buildSkillCommand = (skill: SkillItem) => {
    return skill.cliTemplate
      .replace('{{TASK_ID}}', task.id)
      .replace('{{REPO_PATH}}', task.repoPath)
      .replace('{{SSH_HOST}}', task.sshHost)
      .replace('{{PA_DATA}}', paDataset ? paDataset.dataPath : '/data/rf_bench/latest.csv');
  };

  const handleAddComment = (e: FormEvent) => {
    e.preventDefault();
    if (!commentText.trim()) return;
    onAppendTimeline({
      time: '刚刚',
      author: '当前用户',
      tag: '进展记录',
      content: commentText.trim()
    });
    setCommentText('');
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-slate-900/20" onClick={onClose} />
      <div className="relative z-10 w-full md:max-w-[590px] bg-white h-full border-l border-[#E2E8F0] shadow-xl flex flex-col">
        {/* 抽屉头部 */}
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="font-mono text-sm font-semibold text-slate-900">{task.id}</span>
            <select
              value={task.status}
              onChange={(e) => onStatusChange(e.target.value as TaskStatus)}
              className="text-xs font-medium px-2 py-1 rounded-md border border-[#E2E8F0] bg-slate-50 text-slate-700 focus:outline-none focus:border-[#2563EB]"
            >
              {ALL_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
            <span className="text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-600">
              {task.domain}
            </span>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
            title="关闭 (ESC)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 抽屉主体可滚动区域 */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900 leading-snug">{task.title}</h2>
            <p className="text-xs text-slate-600 mt-2 leading-relaxed">{task.spec}</p>
          </div>

          <section className="rf-related">
            <div className="flex items-center justify-between mb-2">
              <h3 className="font-semibold text-sm">关联运行 · {runs.length}</h3>
              <button className="wb-btn primary" onClick={() => onStart()}><Play size={14}/>发起任务</button>
            </div>
            {runs.map(run => <button key={run.id} onClick={() => onOpenRun(run.id)}>
              <span>{run.id} · {run.title}</span><span>{stateLabel(run)} ↗</span>
            </button>)}
          </section>
          <div className="p-3.5 rounded-xl bg-slate-50 border border-[#E2E8F0] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  value={selectedEnv}
                  onChange={(e) => setSelectedEnv(e.target.value as 'ssh' | 'local')}
                  className="text-xs px-2 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-slate-700"
                >
                  <option value="ssh">Remote-SSH ({task.sshHost})</option>
                  <option value="local">本地 IDE 目录</option>
                </select>
                <button
                  onClick={() => onCopy(ideUri, `已复制 IDE 地址`)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium rounded-lg"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  复制 IDE 地址
                </button>
              </div>

              {/* 运行 Skill 下拉 */}
              <div className="relative">
                <button
                  onClick={() => setSkillMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-medium rounded-lg"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  运行 Skill
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>

                {skillMenuOpen && (
                  <div className="absolute left-0 sm:left-auto sm:right-0 mt-1.5 w-64 bg-white border border-[#E2E8F0] rounded-xl shadow-lg py-1.5 z-30">
                    <div className="px-3 py-1 text-[10px] font-medium text-slate-400">
                      已启用的 Skills ({enabledSkills.length})
                    </div>
                    {enabledSkills.map((sk) => (
                      <button
                        key={sk.id}
                        onClick={() => {
                          setActiveSkillRun(sk);
                          setSkillMenuOpen(false);
                        }}
                        className="w-full text-left px-3 py-2 hover:bg-slate-50 flex items-center justify-between"
                      >
                        <div>
                          <div className="font-mono text-xs font-medium text-slate-800">{sk.name}</div>
                          <div className="text-[10px] text-slate-400">{sk.stageLabel}</div>
                        </div>
                        <span className="font-mono text-[10px] text-slate-400">{sk.version}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="font-mono text-[11px] text-slate-500 bg-white px-2.5 py-1.5 rounded border border-[#E2E8F0] truncate">
              {ideUri}
            </div>

            {/* 选中 Skill 后的内联命令预览框 */}
            {activeSkillRun && (
              <div className="p-3 rounded-lg bg-white border border-blue-200 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#2563EB] font-mono">
                    {activeSkillRun.name} ({activeSkillRun.version})
                  </span>
                  <button
                    onClick={() => setActiveSkillRun(null)}
                    className="text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <pre className="font-mono text-[11px] bg-slate-900 text-slate-100 p-2.5 rounded-lg overflow-x-auto whitespace-pre-wrap">
                  {buildSkillCommand(activeSkillRun)}
                </pre>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => onCopy(buildSkillCommand(activeSkillRun), 'Agent 执行指令已复制')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-slate-900 text-white text-xs rounded-md hover:bg-slate-800"
                  >
                    <Copy className="w-3 h-3" />
                    复制 Agent 指令
                  </button>
                  <button
                    onClick={() => onStart(activeSkillRun)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-blue-50 text-[#2563EB] border border-blue-200 text-xs font-medium rounded-md hover:bg-blue-100"
                  >
                    <Play className="w-3 h-3" />
                    启动模拟运行
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* 目标指标规格 */}
          {task.targetMetrics && task.targetMetrics.length > 0 && (
            <div>
              <div className="text-xs font-semibold text-slate-700 mb-2">目标指标约束</div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {task.targetMetrics.map((m) => (
                  <div key={m.label} className="p-2.5 rounded-lg bg-slate-50 border border-[#E2E8F0]">
                    <div className="text-[11px] text-slate-500">{m.label}</div>
                    <div className="font-mono text-xs font-semibold text-slate-900 mt-1">{m.target}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 只读代码 / Review 证据片段 */}
          {task.reviewSnippet && (
            <div className="rounded-xl border border-[#E2E8F0] overflow-hidden">
              <div className="px-3.5 py-2 bg-slate-50 border-b border-[#E2E8F0] flex items-center justify-between text-xs">
                <div className="flex items-center gap-1.5 font-mono text-slate-700">
                  <FileCode2 className="w-3.5 h-3.5 text-slate-500" />
                  {task.reviewSnippet.file} · {task.reviewSnippet.line}
                </div>
                <span
                  className={`font-mono text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                    task.reviewSnippet.severity === 'PASS'
                      ? 'bg-emerald-50 text-emerald-700'
                      : task.reviewSnippet.severity === 'HIGH'
                      ? 'bg-rose-50 text-rose-700'
                      : 'bg-amber-50 text-amber-700'
                  }`}
                >
                  {task.reviewSnippet.severity} · 只读证据
                </span>
              </div>
              <div className="px-3.5 py-2 text-xs text-slate-600 bg-white border-b border-slate-100">
                {task.reviewSnippet.summary}
              </div>
              <pre className="p-3.5 text-[11px] font-mono bg-slate-900 text-slate-200 overflow-x-auto leading-relaxed">
                {task.reviewSnippet.code}
              </pre>
            </div>
          )}

          {/* 内嵌 PA 波形微缩图 */}
          {paDataset && (
            <div className="rounded-xl border border-[#E2E8F0] p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-slate-800">关联 PA 波形</div>
                  <div className="text-[11px] text-slate-500">{paDataset.name}</div>
                </div>
                <button
                  onClick={() => onJumpPa(paDataset.id)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#2563EB] bg-blue-50 rounded-lg hover:bg-blue-100 shrink-0"
                >
                  在 PA 分析台打开
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="h-36 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={paDataset[paDataset.importedChart ?? "spectrum"]} margin={{ top: 5, right: 10, left: -24, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                    <XAxis dataKey="x" type="number" domain={['dataMin','dataMax']} tickCount={5} tick={{ fontSize: 10, fill: '#94a3b8' }} />
                    <YAxis tick={{ fontSize: 10, fill: '#94a3b8' }} domain={['auto', 'auto']} />
                    <Tooltip contentStyle={{ fontSize: 11, borderRadius: 8, borderColor: '#e2e8f0' }} />
                    <Line isAnimationActive={false} type="monotone" dataKey="before" name="优化前" stroke="#94a3b8" strokeDasharray="4 4" dot={false} strokeWidth={1.5} />
                    <Line isAnimationActive={false} type="monotone" dataKey="after" name="优化后" stroke="#2563EB" dot={false} strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          {/* 进展记录时间线 */}
          <div className="space-y-3">
            <div className="text-xs font-semibold text-slate-700">闭环进展记录</div>
            <div className="space-y-2.5">
              {task.timeline.map((item, idx) => (
                <div key={idx} className="p-3 rounded-lg bg-slate-50 border border-slate-100 space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-slate-800">{item.author}</span>
                      <span className="px-1.5 py-0.5 rounded bg-white border border-[#E2E8F0] text-slate-500">
                        {item.tag}
                      </span>
                    </div>
                    <span className="text-slate-400">{item.time}</span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{item.content}</p>
                </div>
              ))}
            </div>

            <form onSubmit={handleAddComment} className="flex gap-2">
              <input
                type="text"
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                placeholder="补充实测结论、MR 编号或排查记录..."
                className="flex-1 px-3 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#2563EB]"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 px-3 py-1.5 bg-slate-900 text-white text-xs font-medium rounded-lg hover:bg-slate-800"
              >
                <Send className="w-3 h-3" />
                记录
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 模块 3：PA 与射频分析台
// ============================================================================

interface PaAnalyzerModuleProps {
  onDiagnose: (dataset: PaDataset) => void;
  datasets: PaDataset[];
  setDatasets: Dispatch<SetStateAction<PaDataset[]>>;
  selectedId: string;
  setSelectedId: (id: string) => void;
  onShowToast: (message: string, type?: ToastState['type']) => void;
  onOpenLinkedTask: (taskId: string) => void;
}

export function PaAnalyzerModule({
  onDiagnose,
  datasets,
  setDatasets,
  selectedId,
  setSelectedId,
  onShowToast,
  onOpenLinkedTask
}: PaAnalyzerModuleProps) {
  const [chartType, setChartType] = useState<ChartType>(datasets.find(d => d.id === selectedId)?.importedChart ?? 'spectrum'); // spectrum | amam | ampm
  const [visibleSeries, setVisibleSeries] = useState<Record<SeriesKey, boolean>>({
    before: true,
    after: true,
    sim: false
  });
  const chartWrapperRef = useRef<HTMLDivElement>(null);

  const current = datasets.find((d) => d.id === selectedId) || datasets[0];
  const chartData = current[chartType];

  const axisLabels: Record<ChartType, { x: string; y: string }> = {
    spectrum: { x: '频偏 (MHz)', y: '功率谱密度 (dBm/Hz)' },
    amam: { x: '输入功率 Pin (dBm)', y: '增益 Gain (dB)' },
    ampm: { x: '输入功率 Pin (dBm)', y: '相位偏移 (deg)' }
  };

  // 客户端解析 3 列 CSV (x,before,after)
  const handleCsvUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = String(ev.target?.result || '');
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const parsed: WaveformPoint[] = [];
      lines.forEach((line) => {
        const parts = line.split(',').map((p) => p.trim() === '' ? NaN : Number(p.trim()));
        if (parts.length === 3 && parts.every(Number.isFinite)) {
          parsed.push({ x: parts[0], before: parts[1], after: parts[2] });
        }
      });
      if (parsed.length < 3) {
        onShowToast('CSV 需包含至少 3 行三列数值：x,before,after', 'info');
        return;
      }
      const newId = `custom-${Date.now()}`;
      const newDataset: PaDataset = {
        importedChart: chartType,
        spectrum: [], amam: [], ampm: [],
        metrics: null,
        dataPath: file.name,
        id: newId,
        name: `本地导入：${file.name}`,
        description: `已解析 ${parsed.length} 个实测采样点（当前加载至 ${chartType.toUpperCase()} 视图）`,
        linkedTaskId: null,
        [chartType]: parsed
      };
      setDatasets((prev) => [newDataset, ...prev]);
      setSelectedId(newId);
      setVisibleSeries({before:true, after:true, sim:false});
      onShowToast(`已加载 ${file.name} (${parsed.length} 点)`, 'success');
    };
    reader.onerror = () => onShowToast('文件读取失败，请检查 CSV 文件');
    reader.readAsText(file);
    e.target.value = '';
  };

  // 导出高清 PNG
  const handleExportPng = () => {
    const svg = chartWrapperRef.current?.querySelector('svg');
    if (!svg) return;
    const serializer = new XMLSerializer();
    const svgStr = serializer.serializeToString(svg);
    const canvas = document.createElement('canvas');
    const rect = svg.getBoundingClientRect();
    const scale = 2;
    canvas.width = rect.width * scale;
    canvas.height = rect.height * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = new Image();
    const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    img.onload = () => {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      const a = document.createElement('a');
      a.download = `${current.id}-${chartType}.png`;
      a.href = canvas.toDataURL('image/png');
      a.click();
      onShowToast('高清波形图 PNG 已导出', 'success');
    };
    img.onerror = () => { URL.revokeObjectURL(url); onShowToast('无法生成波形图片，请重试'); };
    img.src = url;
  };

  const kpiList = !current.metrics ? [] : [
    { label: '左邻道 ACLR', ...current.metrics.aclrLeft },
    { label: '右邻道 ACLR', ...current.metrics.aclrRight },
    { label: '矢量误差 EVM', ...current.metrics.evm },
    { label: '功放效率 PAE', ...current.metrics.pae }
  ];

  return (
    <div className="space-y-5">
      {/* 顶部控制条 */}
      <div className="bg-white rounded-xl border border-[#E2E8F0] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1 min-w-0 flex-auto w-full xl:w-auto">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={current.id}
              onChange={(e) => {
                setSelectedId(e.target.value);
                setVisibleSeries({before:true, after:true, sim:false});
                setChartType(datasets.find(d => d.id === e.target.value)?.importedChart ?? 'spectrum');
              }}
              className="text-sm font-semibold text-slate-900 bg-slate-50 border border-[#E2E8F0] rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-[#2563EB] max-w-full"
            >
              {datasets.map((ds) => (
                <option key={ds.id} value={ds.id}>
                  {ds.name}
                </option>
              ))}
            </select>
            {current.linkedTaskId && (
              <button
                onClick={() => current.linkedTaskId && onOpenLinkedTask(current.linkedTaskId)}
                className="font-mono text-xs px-2 py-1 rounded-md bg-blue-50 text-[#2563EB] hover:bg-blue-100"
              >
                查看关联 {current.linkedTaskId} ↗
              </button>
            )}
          </div>
          <p className="text-xs text-slate-500">{current.description}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
            {(
              [
                { k: 'spectrum', l: '频谱图 ACLR' },
                { k: 'amam', l: 'AM-AM 增益' },
                { k: 'ampm', l: 'AM-PM 相位' }
              ] as const
            ).map((tab) => (
              <button
                key={tab.k}
                disabled={!current[tab.k].length} onClick={() => setChartType(tab.k)}
                className={`px-2.5 py-1.5 rounded-md transition-colors ${
                  chartType === tab.k ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {tab.l}
              </button>
            ))}
          </div>

          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            导入 CSV
            <input type="file" accept=".csv,.txt" className="hidden" onChange={handleCsvUpload} />
          </label>

          <button
            onClick={handleExportPng}
            className="wb-btn"
          >
            <Download className="w-3.5 h-3.5" />
            导出 PNG
          </button>
        </div>
      </div>

      <div className={current.id === "pa-case-1" ? "panel-note pa-warning" : "panel-note"}>
        <span>{current.importedChart ? '本地三列数据 · 未提供独立 KPI，仅读取当前曲线' : current.id === 'pa-case-1' ? '右邻道高于目标 0.2 dB · 目标为双侧 ACLR < −48.0 dBc' : '样例数据 · 对比优化前后波形，查看异常假设与复测建议'}</span>
        <button className="wb-btn primary" onClick={() => onDiagnose(current)}><Sparkles size={15}/>发起异常诊断</button>
      </div>
      {/* 4 张 KPI 对比卡 */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {kpiList.map((k) => (
          <div key={k.label} className="bg-white rounded-xl border border-[#E2E8F0] p-4">
            <div className="text-xs text-slate-500">{k.label}</div>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
              <span className={current.id === "pa-case-1" && k.label === "右邻道 ACLR" ? "text-xl font-semibold text-amber-700" : "text-xl font-semibold text-slate-900"}>{k.after}</span>
              <span className="text-xs font-medium text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                {k.delta}
              </span>
            </div>
            <div className="mt-1 font-mono text-[11px] text-slate-400">优化前 {k.before}</div>
          </div>
        ))}
      </div>

      {/* 主波形画布 */}
      <div className="bg-white rounded-xl border border-[#E2E8F0] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-slate-500 font-mono">
            X: {axisLabels[chartType].x} · Y: {axisLabels[chartType].y}
          </div>

          {/* 交互式图例开关 */}
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { key: 'before', label: '优化前 (DPD OFF)', color: 'bg-slate-400' },
                { key: 'after', label: '优化后 (DPD ON)', color: 'bg-[#2563EB]' },
                { key: 'sim', label: '仿真模型 (Sim)', color: 'bg-emerald-500' }
              ] as const
            ).filter(s => !current.importedChart || s.key !== 'sim').map((s) => (
              <button
                key={s.key}
                disabled={visibleSeries[s.key] && Object.values(visibleSeries).filter(Boolean).length === 1}
                onClick={() =>
                  setVisibleSeries((prev) => ({ ...prev, [s.key]: !prev[s.key] }))
                }
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs border transition-colors ${
                  visibleSeries[s.key]
                    ? 'bg-slate-50 border-slate-300 text-slate-800 font-medium'
                    : 'bg-white border-[#E2E8F0] text-slate-400'
                }`}
              >
                <span className={`w-2 h-2 rounded-full ${s.color} ${!visibleSeries[s.key] && 'opacity-30'}`} />
                {s.label}
              </button>
            ))}
          </div>
        </div>

        <div ref={chartWrapperRef} className="w-full h-[380px]">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData} margin={{ top: 10, right: 20, left: 0, bottom: 10 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
              <XAxis
                dataKey="x" type="number" domain={["dataMin","dataMax"]} tickCount={7} minTickGap={18} tickLine={false}
                tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'monospace' }}
                stroke="#cbd5e1"
              />
              <YAxis
                tick={{ fontSize: 11, fill: '#64748b', fontFamily: 'monospace' }}
                stroke="#cbd5e1"
                domain={['auto', 'auto']}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#ffffff',
                  borderColor: '#e2e8f0',
                  borderRadius: '8px',
                  fontSize: '12px',
                  fontFamily: 'monospace'
                }}
              />
              {visibleSeries.before && (
                <Line isAnimationActive={false}
                  type="monotone"
                  dataKey="before"
                  name="优化前 (DPD OFF)"
                  stroke="#94a3b8"
                  strokeWidth={2}
                  strokeDasharray="5 4"
                  dot={false}
                />
              )}
              {visibleSeries.after && (
                <Line isAnimationActive={false}
                  type="monotone"
                  dataKey="after"
                  name="优化后 (DPD ON)"
                  stroke="#2563EB"
                  strokeWidth={2.5}
                  dot={false}
                />
              )}
              {visibleSeries.sim && !current.importedChart && (
                <Line isAnimationActive={false}
                  type="monotone"
                  dataKey="sim"
                  name="仿真模型 (Sim)"
                  stroke="#10b981"
                  strokeWidth={1.8}
                  strokeDasharray="2 2"
                  dot={false}
                />
              )}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 模块 4：资料与复盘库
// ============================================================================

interface DocsModuleProps {
  docs: DocItem[];
  selectedTag: string;
  setSelectedTag: (tag: string) => void;
  selectedDocId: string;
  setSelectedDocId: (id: string) => void;
  onCopyCode: (code: string) => void;
}

export function DocsModule({ docs, selectedTag, setSelectedTag, selectedDocId, setSelectedDocId, onCopyCode }: DocsModuleProps) {
  const tags = ['全部', 'PA 分析', 'DPD 算法', '嵌入式规范', '经典复盘'];
  const filtered = selectedTag === '全部' ? docs : docs.filter((d) => d.tag === selectedTag);
  const current = filtered.find((d) => d.id === selectedDocId) || filtered[0];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* 左侧 32% 目录栏 */}
      <div className="lg:col-span-4 space-y-3">
        <div>
          <h1 className="wb-section-title">资料与复盘库</h1>
          <p className="text-xs text-slate-500 mt-0.5">算法公式、PA 异常复盘与嵌入式规范沉淀</p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {tags.map((t) => (
            <button
              key={t}
              onClick={() => setSelectedTag(t)}
              className={`px-2.5 py-1 text-xs rounded-md border transition-colors ${
                selectedTag === t
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-[#E2E8F0] hover:bg-slate-50'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <div className="space-y-2">
          {filtered.map((doc) => {
            const active = current?.id === doc.id;
            return (
              <div
                key={doc.id}
                onClick={() => setSelectedDocId(doc.id)}
                className={`p-3.5 rounded-xl border cursor-pointer transition-colors bg-white ${
                  active ? 'border-[#2563EB] ring-1 ring-[#2563EB]' : 'border-[#E2E8F0] hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#2563EB] font-medium">{doc.tag}</span>
                  <span className="font-mono text-slate-400">{doc.updatedAt}</span>
                </div>
                <div className="mt-1.5 text-sm font-medium text-slate-900 leading-snug">
                  {doc.title}
                </div>
                <p className="mt-1 text-xs text-slate-500 line-clamp-2">{doc.summary}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* 右侧 68% 阅读区 */}
      <div className="lg:col-span-8 bg-white rounded-xl border border-[#E2E8F0] p-6 lg:p-8">
        {current ? (
          <article className="space-y-6 max-w-3xl">
            <div className="border-b border-slate-100 pb-4">
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <span className="px-2 py-0.5 rounded bg-blue-50 text-[#2563EB] font-medium">
                  {current.tag}
                </span>
                <span>作者：{current.author}</span>
                <span>·</span>
                <span className="font-mono">更新于 {current.updatedAt}</span>
              </div>
              <h2 className="text-xl font-semibold text-slate-900 mt-3">{current.title}</h2>
              <p className="text-sm text-slate-500 mt-2">{current.summary}</p>
            </div>

            <div className="space-y-5">
              {current.sections.map((sec, idx) => (
                <div key={idx} className="space-y-2.5">
                  {sec.heading && (
                    <h3 className="text-sm font-semibold text-slate-900">{sec.heading}</h3>
                  )}
                  {sec.body && (
                    <p className="text-sm text-slate-600 leading-relaxed">{sec.body}</p>
                  )}
                  {sec.type === 'equation' && (
                    <div className="p-4 rounded-lg bg-slate-50 border border-[#E2E8F0] font-mono text-xs sm:text-sm text-slate-800 overflow-x-auto whitespace-pre leading-relaxed">
                      {sec.content}
                    </div>
                  )}
                  {sec.type === 'code' && (
                    <div className="rounded-lg overflow-hidden border border-[#E2E8F0]">
                      <div className="px-3 py-1.5 bg-slate-800 text-slate-300 flex items-center justify-between text-[11px] font-mono">
                        <span>{sec.language || 'code'}</span>
                        <button
                          onClick={() => sec.content && onCopyCode(sec.content)}
                          className="inline-flex items-center gap-1 hover:text-white"
                        >
                          <Copy className="w-3 h-3" />
                          复制
                        </button>
                      </div>
                      <pre className="p-4 bg-slate-900 text-slate-100 font-mono text-xs overflow-x-auto leading-relaxed">
                        {sec.content}
                      </pre>
                    </div>
                  )}
                  {sec.bullets && (
                    <ul className="space-y-2 text-sm text-slate-600">
                      {sec.bullets.map((b, bIdx) => (
                        <li key={bIdx} className="flex items-start gap-2">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB] mt-2 shrink-0" />
                          <span className="leading-relaxed">{b}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </article>
        ) : (
          <div className="text-sm text-slate-400">暂无匹配文档</div>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// 模块 5：Skills 与插件管理
// ============================================================================

interface SkillsModuleProps {
  skills: SkillItem[];
  category: string;
  setCategory: (category: string) => void;
  onToggleEnabled: (skillId: string) => void;
  onOpenDrawer: (skillId: string) => void;
  onCopyCmd: (cmd: string) => void;
  onOpenNewModal: () => void;
}

export function SkillsModule({
  skills,
  category,
  setCategory,
  onToggleEnabled,
  onOpenDrawer,
  onCopyCmd,
  onOpenNewModal
}: SkillsModuleProps) {
  const categories = ['全部', 'Agent Skill', 'PA 计算插件', '环境连接器'];
  const filtered =
    category === '全部' ? skills : skills.filter((s) => s.category === category);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="wb-section-title">Skills 与插件管理</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            启用后可在工单详情中选择并模拟运行。
          </p>
        </div>
        <button
          onClick={onOpenNewModal}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-medium rounded-lg"
        >
          <Plus className="w-3.5 h-3.5" />
          注册 Skill
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {categories.map((c) => (
          <button
            key={c}
            onClick={() => setCategory(c)}
            className={`px-2.5 py-1 text-xs rounded-md border transition-colors ${
              category === c
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-600 border-[#E2E8F0] hover:bg-slate-50'
            }`}
          >
            {c}
          </button>
        ))}
      </div>

      {/* Skill 卡片网格 */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {filtered.map((sk) => (
          <div
            key={sk.id}
            className={`bg-white rounded-xl border p-4 flex flex-col justify-between transition-colors ${
              sk.enabled ? 'border-[#E2E8F0]' : 'border-slate-200 opacity-75'
            }`}
          >
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-slate-900">{sk.name}</span>
                    <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                      {sk.version}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-[11px]">
                    <span className="text-slate-500">{sk.category}</span>
                    <span className="text-slate-300">·</span>
                    <span className="text-[#2563EB]">{sk.stageLabel}</span>
                  </div>
                </div>

                {/* 启用/停用 Toggle */}
                <button
                  onClick={() => onToggleEnabled(sk.id)}
                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full transition-colors ${
                    sk.enabled ? 'bg-[#2563EB]' : 'bg-slate-300'
                  }`}
                  title={sk.enabled ? '已启用（点击停用）' : '已停用（点击启用）'}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform mt-0.5 ${
                      sk.enabled ? 'translate-x-4.5' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>

              <p className="text-xs text-slate-600 leading-relaxed">{sk.summary}</p>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
              <button
                onClick={() => onOpenDrawer(sk.id)}
                className="text-xs font-medium text-[#2563EB] hover:underline"
              >
                查看契约与配置
              </button>
              <button
                onClick={() => onCopyCmd(sk.cliTemplate)}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-600 bg-slate-50 border border-[#E2E8F0] rounded-md hover:bg-slate-100"
              >
                <Copy className="w-3 h-3" />
                复制调用命令
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ============================================================================
// 右侧详情抽屉：Skill 工程契约 (46% 宽度)
// ============================================================================

interface SkillContractDrawerProps {
  skill: SkillItem;
  onClose: () => void;
  onToggleEnabled: () => void;
  onToggleRule: (ruleId: string) => void;
  onCopy: (text: string, successMsg?: string) => void;
}

export function SkillContractDrawer({ skill, onClose, onToggleEnabled, onToggleRule, onCopy }: SkillContractDrawerProps) {
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-slate-900/20" onClick={onClose} />
      <div className="relative z-10 w-full md:w-[54%] lg:w-[46%] bg-white h-full border-l border-[#E2E8F0] shadow-xl flex flex-col">
        <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="font-mono text-sm font-semibold text-slate-900">{skill.name}</span>
            <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
              {skill.version}
            </span>
            <span className="text-xs px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 font-medium">
              Benchmark: {skill.benchmark.status}
            </span>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <div className="flex items-center justify-between p-3.5 rounded-xl bg-slate-50 border border-[#E2E8F0]">
            <div>
              <div className="text-xs font-medium text-slate-800">
                挂载位置：{skill.stageLabel}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">{skill.benchmark.score}</div>
            </div>
            <button
              onClick={onToggleEnabled}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                skill.enabled
                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                  : 'bg-white text-slate-600 border border-[#E2E8F0]'
              }`}
            >
              {skill.enabled ? '已启用' : '已停用'}
            </button>
          </div>

          <p className="text-xs text-slate-600 leading-relaxed">{skill.summary}</p>

          {/* I/O 契约 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
              <div className="text-xs font-semibold text-slate-700 mb-1.5">输入契约 (Inputs)</div>
              <ul className="space-y-1 text-xs text-slate-600">
                {skill.inputs.map((i) => (
                  <li key={i}>• {i}</li>
                ))}
              </ul>
            </div>
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-100">
              <div className="text-xs font-semibold text-slate-700 mb-1.5">标准产物 (Outputs)</div>
              <ul className="space-y-1 text-xs text-slate-600">
                {skill.outputs.map((o) => (
                  <li key={o}>• {o}</li>
                ))}
              </ul>
            </div>
          </div>

          {/* CLI 模板 */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">CLI / 协议调用模板</span>
              <button
                onClick={() => onCopy(skill.cliTemplate, '调用模板已复制')}
                className="inline-flex items-center gap-1 text-xs text-[#2563EB] hover:underline"
              >
                <Copy className="w-3 h-3" />
                复制
              </button>
            </div>
            <pre className="p-3 rounded-lg bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto">
              {skill.cliTemplate}
            </pre>
          </div>

          {/* 规则子开关 */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-700">子规则开关配置</div>
            {skill.rules.map((r) => (
              <div
                key={r.id}
                onClick={() => onToggleRule(r.id)}
                className="flex items-center justify-between p-2.5 rounded-lg border border-[#E2E8F0] hover:bg-slate-50 cursor-pointer"
              >
                <span className="text-xs text-slate-700">{r.label}</span>
                <span
                  className={`font-mono text-[10px] px-1.5 py-0.5 rounded ${
                    r.enabled ? 'bg-blue-50 text-[#2563EB]' : 'bg-slate-100 text-slate-400'
                  }`}
                >
                  {r.enabled ? 'ON' : 'OFF'}
                </span>
              </div>
            ))}
          </div>

          {/* SKILL.md 预览 */}
          <div className="space-y-1.5">
            <div className="text-xs font-semibold text-slate-700">SKILL.md 说明预览</div>
            <pre className="p-3.5 rounded-lg bg-slate-50 border border-[#E2E8F0] font-mono text-[11px] text-slate-700 whitespace-pre-wrap leading-relaxed">
              {skill.skillMd}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// 弹窗：新建任务 / 注册 Skill
// ============================================================================

interface NewTaskModalProps {
  nextIds: Record<TaskType, string>;
  stages: WorkflowStage[];
  paDatasets: PaDataset[];
  onClose: () => void;
  onCreate: (task: WorkbenchTask) => void;
}

export function NewTaskModal({ nextIds, stages, paDatasets, onClose, onCreate }: NewTaskModalProps) {
  const [type, setType] = useState<TaskType>('REQ');
  const [title, setTitle] = useState('');
  const [domain, setDomain] = useState('射频算法');
  const [stageId, setStageId] = useState(stages[0].id);
  const assignee = '林工';
  const [linkedPaId, setLinkedPaId] = useState('');
  const [spec, setSpec] = useState('');

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const num = nextIds[type];
    onCreate({
      id: `${type}-${num}`,
      type,
      title: title.trim(),
      status: '待分诊',
      domain,
      stageId,
      assignee: assignee || '未指派',
      updatedAt: '刚刚',
      repoPath: domain === '射频算法' ? '/workspace/dpd_sim' : '/workspace/rf_dpd_core',
      sshHost: 'dev@rf-lab-01',
      linkedPaId: linkedPaId || null,
      spec: spec.trim() || '待补充详细指标约束与复现路径。',
      targetMetrics: [{ label: '目标状态', target: '验收达标' }],
      reviewSnippet: null,
      timeline: [
        { time: '刚刚', author: assignee || '当前用户', tag: '新建', content: '创建任务并进入待分诊队列。' }
      ]
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-slate-900/25" onClick={onClose} />
      <form
        onSubmit={handleSubmit}
        className="relative z-10 w-full max-w-lg max-h-[90dvh] overflow-y-auto bg-white rounded-xl border border-[#E2E8F0] shadow-xl p-5 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">新建需求 / 问题</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-slate-600 mb-1">类型</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as TaskType)}
              className="w-full px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-lg bg-white"
            >
              <option value="REQ">需求 (REQ)</option>
              <option value="ISS">问题 (ISS)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">责任域</label>
            <select
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-lg bg-white"
            >
              <option value="射频算法">射频算法</option>
              <option value="嵌入式软件">嵌入式软件</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs text-slate-600 mb-1">标题</label>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="例如：n78 频段高低温切换 ACLR 波动排查"
            className="w-full px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#2563EB]"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-slate-600 mb-1">所属工作流阶段</label>
            <select
              value={stageId}
              onChange={(e) => setStageId(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-lg bg-white"
            >
              {stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.step} · {s.title}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">关联 PA 波形（可选）</label>
            <select
              value={linkedPaId}
              onChange={(e) => setLinkedPaId(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-lg bg-white"
            >
              <option value="">暂不关联</option>
              {paDatasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs text-slate-600 mb-1">规格与约束描述</label>
          <textarea
            rows={3}
            value={spec}
            onChange={(e) => setSpec(e.target.value)}
            placeholder="填写目标指标、复现条件或给 Agent 的关键约束..."
            className="w-full px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-[#2563EB]"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-xs text-slate-600 border border-[#E2E8F0] rounded-lg hover:bg-slate-50"
          >
            取消
          </button>
          <button
            type="submit"
            className="px-4 py-1.5 text-xs font-medium text-white bg-[#2563EB] hover:bg-blue-700 rounded-lg"
          >
            创建并打开
          </button>
        </div>
      </form>
    </div>
  );
}

interface NewSkillModalProps {
  stages: WorkflowStage[];
  onClose: () => void;
  onCreate: (skill: SkillItem) => void;
}

export function NewSkillModal({ stages, onClose, onCreate }: NewSkillModalProps) {
  const [name, setName] = useState('');
  const [version, setVersion] = useState('v1.0.0');
  const [category, setCategory] = useState('Agent Skill');
  const [stageId, setStageId] = useState(stages[3].id);
  const [summary, setSummary] = useState('');
  const [cliTemplate, setCliTemplate] = useState('agent-cli run --skill my-skill --task {{TASK_ID}}');

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const st = stages.find((s) => s.id === stageId) || stages[0];
    onCreate({
      id: `skill-${Date.now()}`,
      name: name.trim(),
      version: version.trim() || 'v1.0.0',
      category,
      enabled: true,
      stageId,
      stageLabel: `阶段${st.step} · ${st.title.slice(0, 6)}`,
      summary: summary.trim() || '自定义工程 Skill 插件。',
      inputs: ['任务上下文 (Task ID)', '代码或数据路径'],
      outputs: ['结构化执行报告'],
      cliTemplate: cliTemplate.trim(),
      benchmark: { status: 'NEW', score: '待运行基准测试' },
      rules: [{ id: 'custom-1', label: '默认严格模式检查', enabled: true }],
      skillMd: `# ${name.trim()} (${version})\n自定义注册的工作台 Skill。`
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-slate-900/25" onClick={onClose} />
      <form
        onSubmit={handleSubmit}
        className="relative z-10 w-full max-w-lg bg-white rounded-xl border border-[#E2E8F0] shadow-xl p-5 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">注册新 Skill / 插件</h3>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-2">
            <label className="block text-xs text-slate-600 mb-1">Skill 名称</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：pa-evm-checker"
              className="w-full px-3 py-1.5 text-xs font-mono border border-[#E2E8F0] rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">版本</label>
            <input
              type="text"
              value={version}
              onChange={(e) => setVersion(e.target.value)}
              className="w-full px-3 py-1.5 text-xs font-mono border border-[#E2E8F0] rounded-lg"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-slate-600 mb-1">分类</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-lg bg-white"
            >
              <option value="Agent Skill">Agent Skill</option>
              <option value="PA 计算插件">PA 计算插件</option>
              <option value="环境连接器">环境连接器</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-600 mb-1">挂载工作流阶段</label>
            <select
              value={stageId}
              onChange={(e) => setStageId(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs border border-[#E2E8F0] rounded-lg bg-white"
            >
              {stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.step} · {s.title}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs text-slate-600 mb-1">一句话说明</label>
          <input
            type="text"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="描述该 Skill 解决什么工程问题"
            className="w-full px-3 py-1.5 text-xs border border-[#E2E8F0] rounded-lg"
          />
        </div>

        <div>
          <label className="block text-xs text-slate-600 mb-1">CLI 调用模板</label>
          <input
            type="text"
            value={cliTemplate}
            onChange={(e) => setCliTemplate(e.target.value)}
            className="w-full px-3 py-1.5 text-xs font-mono border border-[#E2E8F0] rounded-lg"
          />
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-xs text-slate-600 border border-[#E2E8F0] rounded-lg"
          >
            取消
          </button>
          <button
            type="submit"
            className="px-4 py-1.5 text-xs font-medium text-white bg-[#2563EB] rounded-lg"
          >
            注册并启用
          </button>
        </div>
      </form>
    </div>
  );
}