请接收下面两个文件的完整文字内容。我会按顺序分块发送。请只回复：已收到第 1/10 部分。

第 1/10 部分
文件：rf-demo-front-sync.diff
文件片段：1/8
diff --git a/rf-demo/src/App.tsx b/rf-demo/src/App.tsx
index 0831175..e837c33 100644
--- a/rf-demo/src/App.tsx
+++ b/rf-demo/src/App.tsx
@@ -25,6 +25,7 @@ import { GraphifyList, GraphifyPage } from './graphify/GraphifyPage'
 import { useGraphify } from './graphify/api'
 import { DtList, DtPage } from './dt/DtPage'
 import { loadDtReports, type DtGateReport } from './dt/model'
+import { useDtsTickets } from './dts/api'
 import { FvtoolPage } from './fvtool/FvtoolPage'
 import { saveFile } from './reports'
 
@@ -82,6 +83,7 @@ export default function App() {
   const reviews = useReviews()
   const sdd = useSdd()
   const graphify = useGraphify()
+  const dts = useDtsTickets()
   const [reviewId, setReviewId] = useState(currentReview)
   const [sddId, setSddId] = useState(currentSdd)
   const [graphifyId, setGraphifyId] = useState(currentGraphify)
@@ -118,6 +120,13 @@ export default function App() {
   const [quota, setQuota] = useState(false)
   const timeout = useRef<number | undefined>(undefined)
   const activeTask = tasks.find(t => t.id === taskId)
+
+  useEffect(() => {
+    setTasks(prev => {
+      const withoutRemote = prev.filter(t => t.source !== 'dts')
+      return [...dts.tasks, ...withoutRemote]
+    })
+  }, [dts.tasks])
   const skill = skills.find(s => s.id === skillId)
   const run = runs.find(r => r.id === runId)
   const count = runs.filter(r => r.phase === 'running').length
diff --git a/rf-demo/src/data.ts b/rf-demo/src/data.ts
index 47c70b0..aaa63b7 100644
--- a/rf-demo/src/data.ts
+++ b/rf-demo/src/data.ts
@@ -98,6 +98,8 @@ export interface WorkbenchTask {
   targetMetrics: TargetMetric[];
   reviewSnippet: ReviewSnippet | null;
   timeline: TimelineEntry[];
+  remoteUrl?: string;
+  source?: 'local' | 'dts';
 }
 
 // Restore only the previous demo identity. Keep colleagues, agents and free text intact.
diff --git a/rf-demo/src/dt/DtPage.tsx b/rf-demo/src/dt/DtPage.tsx
index 5e598e6..6943198 100644
--- a/rf-demo/src/dt/DtPage.tsx
+++ b/rf-demo/src/dt/DtPage.tsx
@@ -1,4 +1,4 @@
-import { useMemo, useRef, useState, type FormEvent } from 'react'
+import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
 import {
   ArrowLeft, ArrowRight, ArrowUpRight, ChevronDown, ChevronRight, CircleAlert, CircleCheck,
   Copy, Cpu, Download, GitBranch, Hash, Layers, SlidersHorizontal, RotateCcw, Search, ShieldAlert, ShieldCheck, Terminal,
@@ -7,9 +7,10 @@ import type { WorkbenchTask } from '../data'
 import { saveFile } from '../reports'
 import { LaunchComposer } from '../ComposerFrame'
 import { DtGateTrace } from './DtGateTrace'
+import { useDt } from './api'
 import {
   CHIP_TARGETS, KIND_LABELS, STATUS_LABELS, SUITE_LABELS, VERDICT_LABELS,
-  buildSimulatedReport, evaluateGate, loadDtReports, renderDtMarkdown, reproCommand,
+  evaluateGate, loadDtReports, renderDtMarkdown, reproCommand,
   sampleBlockedDt, samplePassedDt, saveDtReports,
   type DtCaseResult, type DtChipTarget, type DtGateReport, type DtSuite,
 } from './model'
@@ -47,11 +48,14 @@ export function DtList({ reports, center = false }: { reports: DtGateReport[]; c
 interface StartProps {
   tasks: WorkbenchTask[]
   initial: string
+  project: string
   reports: DtGateReport[]
-  onLaunch: (report: DtGateReport) => void
+  onLaunch: (input: { project: string; branch: string; task_id: string }) => Promise<void>
+  launching: boolean
+  launchError: string
 }
 
-function StartDt({ tasks, initial, reports, onLaunch }: StartProps) {
+function StartDt({ tasks, initial, project, reports, onLaunch, launching, launchError }: StartProps) {
   const [ticket, setTicket] = useState(initial || tasks[2]?.id || '')
   const [suite, setSuite] = useState<DtSuite>('full')
   const [chipTarget, setChipTarget] = useState<DtChipTarget>('all')
@@ -61,19 +65,10 @@ function StartDt({ tasks, initial, reports, onLaunch }: StartProps) {
   const selectedTask = tasks.find(t => t.id === ticket)
   const autoLabel = !selectedTask ? '自动判断' : selectedTask.type === 'ISS' ? '跟随 DTS' : '跟随 PR'
 
-  function submit(e: FormEvent) {
+  async function submit(e: FormEvent) {
     e.preventDefault()
-    if (!branch.trim()) return
-    const id = 'dt-' + Date.now().toString(36)
-    const report = buildSimulatedReport({
-      id,
-      branch: branch.trim(),
-      suite,
-      chipTarget,
-      task: selectedTask,
-      simulateFail: outcome === 'auto' ? undefined : outcome === 'block',
-    })
-    onLaunch(report)
+    if (!branch.trim() || launching) return
+    await onLaunch({ project, branch: branch.trim(), task_id: selectedTask?.id || '' })
   }
 
   return <div className="dt rf-launch-page">
@@ -86,11 +81,12 @@ function StartDt({ tasks, initial, reports, onLaunch }: StartProps) {
     </header>
 
     <form onSubmit={submit} className="rf-launch">
-      <LaunchComposer icon={<GitBranch size={18}/>} action="模拟执行" disabled={!branch.trim()}>
+      <LaunchComposer icon={<GitBranch size={18}/>} action={launching ? '执行中…' : '执行 DT'} disabled={!branch.trim() || launching || !project}>
         <input type="text" aria-label="测试分支或提交" value={branch}
           onChange={e => setBranch(e.target.value)}
           placeholder="输入待检分支或提交，如 fix/dpd-timeout"/>
       </LaunchComposer>
+      {launchError && <p className="dt-hint">{launchError}</p>}
       <div className="rf-launch-tools">
         <label className="rf-option">
           <Layers size={15}/>{SUITE_LABELS[suite]}
@@ -141,7 +137,7 @@ function StartDt({ tasks, initial, reports, onLaunch }: StartProps) {
 
     <p className="dt-hint">
       <CircleCheck size={14}/>
-      当前使用示例数据，不会实际运行测试或阻止合入。
+      DT 将在远端 Linux clean build 并执行 taihang_test。
     </p>
 
     <DtList reports={reports}/>
@@ -520,26 +516,89 @@ interface PageProps {
   onSaveReports?: (next: DtGateReport[]) => void
 }
 
+function mergeReports(server: DtGateReport[], local: DtGateReport[]) {
+  const reports = new Map(server.map(report => [report.id, report]))
+  for (const report of local) if (!reports.has(report.id)) reports.set(report.id, report)
+  return [...reports.values()].sort((a, b) => b.started - a.started)
+}
+
 export function DtPage({ id, tasks, initial, copy, visit, reports: externalReports, onSaveReports }: PageProps) {
+  const dt = useDt()
+  const [serverReports, setServerReports] = useState<DtGateReport[]>([])
+  const [syncError, setSyncError] = useState('')
+  const [launching, setLaunching] = useState(false)
+  const [launchError, setLaunchError] = useState('')
   const [localReports, setLocalReports] = useState<DtGateReport[]>(loadDtReports)
   const [demoPassed, setDemoPassed] = useState(false)
-  const reports = externalReports ?? localReports
-
-  function launch(report: DtGateReport) {
-    const next = [report, ...reports]
-    if (onSaveReports) onSaveReports(next)
-    else setLocalReports(next)
-    saveDtReports(next)
-    location.hash = 'dt/' + report.id
+  const baseReports = externalReports ?? localReports
+  const reports = useMemo(() => mergeReports(serverReports, baseReports), [serverReports, baseReports])
+  const project = useMemo(() => {
+    const projects = Object.entries(dt.data?.projects ?? {})
+    return projects.find(([, remote]) => remote.available)?.[0] ?? projects[0]?.[0] ?? ''
+  }, [dt.data])
+
+  useEffect(() => {
+    if (!dt.data) return
+    const targets = dt.data.runs.filter(run =>
+      run.status === 'completed' && run.stats?.verdict && !serverReports.some(report => report.id === run.id)
+    )
+    if (!targets.length) return
+    let cancelled = false
+    void (async () => {
+      try {
+        const details = await Promise.all(targets.map(run => dt.detail(run.id)))
+        const next = details.map(detail => detail.report).filter((report): report is DtGateReport => Boolean(report))
+        if (!cancelled) setServerReports(prev => mergeReports(next, prev))
+      } catch {
+        if (!cancelled) setSyncError('同步远端 DT 结果失败。')
+      }
+    })()
+    return () => { cancelled = true }
+  }, [dt.data, dt.detail, serverReports])
+
+  useEffect(() => {
+    if (!serverReports.length) return
+    if (onSaveReports) onSaveReports(reports)
+    else setLocalReports(reports)
+    saveDtReports(reports)
+  }, [serverReports, onSaveReports])
+
+  async function launch(input: { project: string; branch: string; task_id: string }) {
+    if (!input.project) {
+      setLaunchError('本地 DT 服务没有可用项目。')
+      return
+    }
+    setLaunching(true)
+    setLaunchError('')
+    try {
+      await dt.launch(input)
+    } catch (error) {
+      setLaunchError(error instanceof Error ? error.message : 'DT 启动失败。')
+    } finally {
+      setLaunching(false)
+    }
   }
 
   if (!id) {
-    return <StartDt tasks={tasks} initial={initial} reports={reports} onLaunch={launch}/>
+    return <StartDt
请接收第 2/10 部分，只回复：已收到第 2/10 部分。

第 2/10 部分
文件：rf-demo-front-sync.diff
文件片段：2/8
+      tasks={tasks} initial={initial} project={project} onLaunch={launch}
+      reports={reports} launching={launching} launchError={launchError || syncError}
+    />
   }
 
   const demo = id === 'example'
+  const run = dt.data?.runs.find(item => item.id === id)
   const report = demo ? (demoPassed ? samplePassedDt : sampleBlockedDt) : reports.find(r => r.id === id)
   if (!report) {
+    if (run) {
+      return <div className="dt rf-launch-page">
+        <a href="#dt" className="dt-ghost"><ArrowLeft size={15}/>全部门禁</a>
+        <p className="dt-hint">
+          {run.status === 'running' ? `正在${run.stage}…` : run.error || 'DT 执行已结束，正在同步报告。'}
+        </p>
+        <button type="button" onClick={() => void dt.refresh()}>刷新状态</button>
+      </div>
+    }
     return <div className="dt rf-launch-page">
       <a href="#dt" className="dt-ghost"><ArrowLeft size={15}/>全部门禁</a>
       <p className="dt-hint">找不到这次 DT 门禁报告，可能已在本地清理。</p>
@@ -552,14 +611,7 @@ export function DtPage({ id, tasks, initial, copy, visit, reports: externalRepor
     demo={demo}
     demoPassed={demoPassed}
     onToggleDemoState={() => setDemoPassed(!demoPassed)}
-    onRerun={() => launch(buildSimulatedReport({
-      id: 'dt-' + Date.now().toString(36),
-      branch: report.branch,
-      suite: report.suite,
-      chipTarget: report.chips.length === 1 ? (report.chips[0] as DtChipTarget) : 'all',
-      task: tasks.find(t => t.id === report.task_id),
-      simulateFail: report.verdict === 'BLOCK',
-    }))}
+    onRerun={() => void launch({ project, branch: report.branch, task_id: report.task_id })}
     copy={copy}
     visit={visit}
   />
diff --git a/rf-demo/src/tracking.ts b/rf-demo/src/tracking.ts
index 5da0203..d1a5d19 100644
--- a/rf-demo/src/tracking.ts
+++ b/rf-demo/src/tracking.ts
@@ -72,23 +72,6 @@ function planExamples() {
   ]
 }
 
-function dtsExamples() {
-  return [
-    example('ISS',53,'双频单发时 NCGL 参数映射不一致','8211 在 BANDB 1L 场景新增 NCGL 映射，6229 对称路径未同步，需要确认两平台的预期行为。','进行中',
-      '已定位到平台映射差异，等待确认 6229 的配置策略。',{pin:1,priority:4,watch:true,severity:'严重',due:day(),next:'对比 8211 与 6229 的映射表',findings:{复现条件:'双频单发 · BANDB 1L'}}),
-    example('ISS',52,'ET 调压切换后首个窗口统计异常','重配载波后首个平均窗口计数未对齐，需对比前后两次配置。','待分诊',
-      '测试侧已补充配置切换前后的日志。',{priority:3,severity:'严重',unread:true,due:day(1)}),
-    example('ISS',51,'CFR 削峰后 EVM 短时抬升','大带宽切换到双载波后首帧 EVM 抬升，需确认削峰阈值。','待分诊',
-      '新增双载波复现样本。',{priority:2,severity:'一般',unread:true,due:day(3)}),
-    example('ISS',50,'功放回退时 DPD 系数更新超时','降低输入功率后偶发系数更新超时，初步排查反馈采样时序。','进行中',
-      '已排除采样中断丢失，正在核对超时判定。',{priority:3,severity:'一般',due:day(-1),watch:true}),
-    example('ISS',49,'高温重启后 PA 曲线采集失败','高温环境下重启后首次采集参数异常。','待验证',
-      '已修订采集顺序，等待高温回归。',{priority:2,severity:'一般',due:day(4),wait:'测试侧提供高温环境'}),
-    example('ISS',44,'单板切换后残留历史采样','切换单板后清除上一轮采样缓存。','已闭环',
-      '单板连续切换回归通过。',{severity:'一般',priority:1}),
-  ]
-}
-
 export function restoreWork(tasks:(WorkbenchTask & {personal?:Tracking})[], seeded:boolean) {
   const defaults:Record<string,Tracking> = {
     'REQ-012':{phase:4,priority:3,watch:true,version:'27B',due:day(2),next:'复测右邻道 ACLR',changed:Date.now()-600000},
@@ -99,10 +82,7 @@ export function restoreWork(tasks:(WorkbenchTask & {personal?:Tracking})[], seed
   const restored = tasks.map(t=>track(t,t.personal ?? defaults[t.id]))
   if (seeded) return restored
   const ids = new Set(tasks.map(t=>t.id))
-  const samples = [...planExamples(), ...dtsExamples()].filter(t=>!ids.has(t.id))
-  const pr = samples.find(t=>t.id==='REQ-023')
-  const issue = samples.find(t=>t.id==='ISS-052')
-  if (pr && issue) { pr.personal.related=[issue.id]; issue.personal.related=[pr.id] }
+  const samples = planExamples().filter(t=>!ids.has(t.id))
   return [...restored, ...samples]
 }
 
diff --git a/rf-demo/bridge/service.py b/rf-demo/bridge/service.py
index 8e3e705..0b5f1a4 100644
--- a/rf-demo/bridge/service.py
+++ b/rf-demo/bridge/service.py
@@ -18,6 +18,8 @@ from fastapi.staticfiles import StaticFiles
 from pydantic import BaseModel, ConfigDict, Field
 
 from . import reports, runner
+from .dt import service as dt_service
+from .dts import service as dts_service
 from .fvtool import service as fvtool_service
 from .graphify import service as graphify_service
 from .sdd import service as sdd_service
@@ -204,7 +206,7 @@ class Reviews:
             self.discussing.discard(key)
 
 
-def create_app(home=ROOT / ".review", config=None, sdd_home=None, graphify_home=None, fvtool_home=None):
+def create_app(home=ROOT / ".review", config=None, sdd_home=None, graphify_home=None, dt_home=None, fvtool_home=None):
     @asynccontextmanager
     async def lifespan(app):
         path = ROOT / "review.local.json"
@@ -212,20 +214,23 @@ def create_app(home=ROOT / ".review", config=None, sdd_home=None, graphify_home=
         app.state.store = store = Reviews(home, local)
         sdd_dir = Path(sdd_home) if sdd_home is not None else (ROOT / ".sdd" if Path(home) == ROOT / ".review" else Path(home).parent / ".sdd")
         gf_dir = Path(graphify_home) if graphify_home is not None else (ROOT / ".graphify" if Path(home) == ROOT / ".review" else Path(home).parent / ".graphify")
+        dt_dir = Path(dt_home) if dt_home is not None else (ROOT / ".dt" if Path(home) == ROOT / ".review" else Path(home).parent / ".dt")
         fv_dir = Path(fvtool_home) if fvtool_home is not None else (ROOT / ".fvtool" if Path(home) == ROOT / ".review" else Path(home).parent / ".fvtool")
         app.state.sdd = sdd_store = sdd_service.SddStore(sdd_dir, local)
         app.state.graphify = gf_store = graphify_service.GraphifyStore(gf_dir, local)
+        app.state.dt = dt_store = dt_service.DtStore(dt_dir, local)
         app.state.fvtool = fv_store = fvtool_service.FvtoolStore(fv_dir)
         try:
             yield
         finally:
-            jobs = [*store.jobs.values(), *sdd_store.jobs.values(), *gf_store.jobs.values()]
+            jobs = [*store.jobs.values(), *sdd_store.jobs.values(), *gf_store.jobs.values(), *dt_store.jobs.values()]
             for job in jobs:
                 job.cancel()
             await asyncio.gather(*jobs, return_exceptions=True)
             store.db.close()
             sdd_store.db.close()
             gf_store.db.close()
+            dt_store.close()
             fv_store.close()
 
     app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
@@ -237,7 +242,7 @@ def create_app(home=ROOT / ".review", config=None, sdd_home=None, graphify_home=
         if (not re.fullmatch(r"(127\.0\.0\.1|localhost)(:\d+)?", host)
                 or origin and origin != "http://" + host
                 or request.headers.get("sec-fetch-site", "same-origin") not in ("same-origin", "none")
-                or request.method == "POST" and request.headers.get("x-frontier") not in ("review", "sdd", "graphify", "fvtool")):
+                or request.method == "POST" and request.headers.get("x-frontier") not in ("review", "sdd", "graphify", "dt", "fvtool")):
             return JSONResponse({"detail": "仅允许本机工作台访问。"}, status_code=403)
         response = await call_next(request)
         response.headers["Cache-Control"] = "no-store"
@@ -304,6 +309,8 @@ def create_app(home=ROOT / ".review", config=None, sdd_home=None, graphify_home=
 
     app.include_router(sdd_service.router())
     app.include_router(graphify_service.router())
+    app.include_router(dt_service.router())
+    app.include_router(dts_service.router())
     app.include_router(fvtool_service.router())
 
     if (ROOT / "dist").exists():
diff --git a/rf-demo/bridge/graphify/runner.py b/rf-demo/bridge/graphify/runner.py
index 0dbcda2..5be44d0 100644
--- a/rf-demo/bridge/graphify/runner.py
+++ b/rf-demo/bridge/graphify/runner.py
@@ -17,10 +17,20 @@ MAX_HTML_BYTES = 24 * 1024 * 1024
 def detect_cli():
     """Detect locally installed graphify CLI (from graphifyy package)."""
     try:
-        cmd = runner.tool("graphify")
-        return {"available": True, "command": cmd, "label": "graphify CLI"}
+        return {"available": True, "command": runner.tool("graphify"), "label": "graphify CLI"}
     except ValueError:
-        return {"available": False, "command": None, "label": ""}
+        pass
+    local = local_tool_path("graphify")
+    if local:
+        return {"available": True, "command": [str(local)], "label": "graphify CLI"}
+    return {"available": False, "command": None, "label": ""}
+
+
+def local_tool_path(name):
+    """Find uv-installed tools when the service was started without ~/.local/bin in PATH."""
+    folder = Path.home() / ".local" / "bin"
+    candidate = folder / (name + (".exe" if os.name == "nt" else ""))
+    return candidate if candidate.is_file() else None
 
 
 def resolve_target(repo_path, subpath=""):
 请接收第 3/10 部分，只回复：已收到第 3/10 部分。

第 3/10 部分
文件：rf-demo-front-sync.diff
文件片段：3/8
diff --git a/rf-demo/tests/dt-graphify.test.mjs b/rf-demo/tests/dt-graphify.test.mjs
index 66af310..e5fe0b6 100644
\--- a/rf-demo/tests/dt-graphify.test.mjs
+++ b/rf-demo/tests/dt-graphify.test.mjs
@@ -4,7 +4,7 @@ import config from '../vite.config.ts'
&#x20;import { functionGraph, moduleChains, localGraphQuery, neighborsOf, sampleGraphData, sampleGraphRun } from '../src/graphify/model.ts'
&#x20;import { buildSimulatedReport, evaluateGate, renderDtMarkdown, reproCommand, sampleBlockedDt, samplePassedDt } from '../src/dt/model.ts'
 
-test('Vite proxies /api/graphify and /api/fvtool in both server and preview with loopback-only bypass', () => {
+test('Vite proxies /api/dt, /api/graphify and /api/fvtool in both server and preview with loopback-only bypass', () => {
&#x20;  const keys = Object.keys(config.server.proxy)
&#x20;  assert.deepEqual(Object.keys(config.preview\.proxy), keys)
&#x20;  const matched = keys.find(k => new RegExp(k).test('/api/graphify'))
@@ -12,6 +12,9 @@ test('Vite proxies /api/graphify and /api/fvtool in both server and preview with
&#x20;  assert.ok(new RegExp(matched).test('/api/graphify/events'))
&#x20;  assert.ok(new RegExp(matched).test('/api/fvtool/capabilities'))
&#x20;  assert.ok(new RegExp(matched).test('/api/fvtool/design'))
\+  assert.ok(new RegExp(matched).test('/api/dt'))
\+  assert.ok(new RegExp(matched).test('/api/dt/events'))
\+  assert.ok(!new RegExp(matched).test('/api/dt-other'))
&#x20;  assert.ok(!new RegExp(matched).test('/api/graphify-other'))
&#x20;  assert.ok(!new RegExp(matched).test('/api/fvtool-other'))
&#x20;  assert.equal(config.server.proxy[matched].bypass({ socket: { remoteAddress: '10.0.0.5' } }), false)
diff --git a/rf-demo/tests/test_graphify.py b/rf-demo/tests/test_graphify.py
index 1df282a..8c298be 100644
\--- a/rf-demo/tests/test_graphify.py
+++ b/rf-demo/tests/test_graphify.py
@@ -10,6 +10,7 @@ from unittest.mock import patch
&#x20;from fastapi.testclient import TestClient
 
&#x20;from bridge import runner
+from bridge.graphify import runner as graphify_runner
&#x20;from bridge.graphify import service as graphify_service
&#x20;from bridge.service import create_app
 
@@ -96,6 +97,8 @@ class GraphifyBridgeTest(unittest.TestCase):
&#x20;            return real_tool(name)
 
&#x20;        scope.enter_context(patch.object(runner, "tool", side_effect=patched_tool))
\+        # Keep host-installed uv tools out of offline tests; the fallback has its own test.
\+        scope.enter_context(patch.object(graphify_runner, "local_tool_path", return_value=None))
&#x20;        self.config = {"host": "codehub.example.com", "projects": {PROJECT: {"repo_path": str(self.repo)}}}
&#x20;        self.app = create_app(self.root / ".review", self.config, sdd_home=self.root / ".sdd", graphify_home=self.root / ".graphify")
&#x20;        self.client = scope.enter_context(TestClient(self.app, base_url="[http://127.0.0.1:8765](http://127.0.0.1:8765)"))
@@ -204,6 +207,15 @@ class GraphifyBridgeTest(unittest.TestCase):
&#x20;        d3 = self.client.get(f"{API}/{uid3}").json()
&#x20;        self.assertEqual(d3["engine"], "graphify-cli")
 
\+    def test_detects_uv_local_bin_cli_when_service_path_is_incomplete(self):
\+        candidate = self.root / "graphify.exe" if sys.platform == "win32" else self.root / "graphify"
\+        candidate.write_text("#!/bin/sh\n", encoding="utf-8")
\+        with patch.object(graphify_runner, "local_tool_path", return_value=candidate):
\+            self.assertTrue(self.client.get(API).json()["cli"])
\+            info = graphify_runner.detect_cli()
\+            self.assertTrue(info["available"])
\+            self.assertEqual(info["command"], [str(candidate)])
\+
&#x20;    def test_restart_marks_interrupted_graphify_run_failed(self):
&#x20;        store = graphify_service.GraphifyStore(self.root / ".graphify-restart", self.config)
&#x20;        self.addCleanup(store.db.close)
diff --git a/rf-demo/tests/tracking.test.mjs b/rf-demo/tests/tracking.test.mjs
index c860768..2da80c5 100644
\--- a/rf-demo/tests/tracking.test.mjs
+++ b/rf-demo/tests/tracking.test.mjs
@@ -13,7 +13,7 @@ test('personal views survive reloading and seed demos only once without replacin
&#x20;  const first=restoreWork([...INITIAL_TASKS,custom],false)
&#x20;  assert.equal(first.find(t=>t.id===custom.id).title,custom.title)
&#x20;  assert.equal(new Set(first.map(t=>t.id)).size,first.length)
\-  assert.ok(!first.find(t=>t.id==='ISS-052').personal.related)
\+  assert.equal(first.find(t=>t.id==='ISS-052'),undefined)
&#x20;  first[0].personal.pin=123
&#x20;  first[0].personal.watch=false
&#x20;  const reloaded=restoreWork(JSON.parse(JSON.stringify(first)).map(restoreTaskProfile),true)
diff --git a/rf-demo/vite.config.ts b/rf-demo/vite.config.ts
index fc55fc7..5ca4187 100644
\--- a/rf-demo/vite.config.ts
+++ b/rf-demo/vite.config.ts
@@ -14,7 +14,7 @@ const localBridge: ProxyOptions = {
&#x20;}
 
&#x20;const proxy = {
\-  '^/api/(?:sdd|reviews|graphify|fvtool)(?:[/?]|$)': localBridge,
\+  '^/api/(?:sdd|reviews|graphify|fvtool|dts|dt)(?:[/?]|$)': localBridge,
&#x20;}
 
&#x20;// [https://vite.dev/config/](https://vite.dev/config/)
diff --git a/rf-demo/src/dt/api.ts b/rf-demo/src/dt/api.ts
new file mode 100644
index 0000000..88595c6
\--- /dev/null
+++ b/rf-demo/src/dt/api.ts
@@ -0,0 +1,124 @@
+import { useCallback, useEffect, useRef, useState } from 'react'
+import type { DtGateReport } from './model'
\+
+export const dtApi = '/api/dt'
+export const portable = location.protocol === 'file:'
\+
+export interface DtStats {
\+  passed: number
\+  failed: number
\+  skipped: number
\+  total: number
\+  verdict?: 'PASS' | 'BLOCK' | 'ERROR'
\+  commit_sha?: string
+}
\+
+export interface DtRunSummary {
\+  id: string
\+  project: string
\+  branch: string
\+  task_id: string
\+  status: 'running' | 'completed' | 'failed' | 'cancelled'
\+  stage: string
\+  error: string
\+  started: number
\+  ended?: number
\+  duration_ms: number
\+  stats?: DtStats | null
+}
\+
+export interface DtRun extends DtRunSummary {
\+  report?: DtGateReport | null
+}
\+
+export interface DtSnapshot {
\+  projects: Record\<string, { available: boolean; host: string }>
\+  runs: DtRunSummary[]
+}
\+
+export async function dtRequest\<T>(path = '', body?: object): Promise\<T> {
\+  let response
\+  try {
\+    response = await fetch(dtApi + path, body ? {
\+      method: 'POST',
\+      body: JSON.stringify(body),
\+      headers: { 'Content-Type': 'application/json', 'X-Frontier': 'dt' },
\+    } : { cache: 'no-store' })
\+  } catch {
\+    throw new Error('本地 DT 服务连接中断，请确认 bridge.service 已启动。')
\+  }
\+  if (!response.headers.get('content-type')?.includes('application/json')) {
\+    throw new Error('未连接本地 DT 服务。')
\+  }
\+  const result = await response.json()
\+  if (!response.ok) throw new Error(typeof result.detail === 'string' ? result.detail : '请检查 DT 输入。')
\+  return result
+}
\+
+export function useDt() {
\+  const [data, set] = useState\<DtSnapshot>()
\+  const [online, connect] = useState(false)
\+  const [loading, check] = useState(!portable)
\+  const serial = useRef(0)
\+  const running = data?.runs.filter(r => r.status === 'running').length ?? 0
\+
\+  const refresh = useCallback(async () => {
\+    if (portable) return
\+    const req = ++serial.current
\+    try {
\+      const snapshot = await dtRequest\<DtSnapshot>()
\+      if (serial.current === req) { set(snapshot); connect(true) }
\+    } catch {
\+      if (serial.current === req) connect(false)
\+    } finally {
\+      if (serial.current === req) check(false)
\+    }
\+  }, [])
\+
\+  useEffect(() => {
\+    if (portable) return
\+    queueMicrotask(() => void refresh())
\+    window\.addEventListener('focus', refresh)
\+    return () => window\.removeEventListener('focus', refresh)
\+  }, [refresh])
\+
\+  useEffect(() => {
\+    if (!running) return
\+    const stream = new EventSource(dtApi + '/events')
\+    stream.onmessage = msg => {
\+      const snapshot: DtSnapshot = JSON.parse(msg.data)
\+      serial.current++
\+      set(snapshot)
\+      connect(true)
\+      if (!snapshot.runs.some(r => r.status === 'running')) stream.close()
\+    }
\+    stream.onerror = () => { connect(false); void refresh() }
\+    return () => stream.close()
\+  }, [running, refresh])
\+
\+  useEffect(() => {
\+    if (portable || online) return
\+    const timer = window\.setInterval(refresh, 5000)
\+    return () => window\.clearInterval(timer)
\+  }, [online, refresh])
\+
\+  const launch = useCallback(async (payload: { project: string; branch: string; task_id: string }) => {
\+    const { id } = await dtRequest<{ id: string }>('', payload)
\+    await refresh()
\+    location.hash = 'dt/' + id
\+    return id
\+  }, [refresh])
\+
\+  const detail = useCallback(async (id: string) => {
\+    return dtRequest\<DtRun>('/' + id)
\+  }, [])
\+
\+  const cancel = useCallback(async (id: string) => {
\+    try { await dtRequest\<DtSnapshot>(\`/${id}/cancel\`, {}) }
\+    finally { await refresh() }
\+  }, [refresh])
\+
\+  return { data, online, loading, running, refresh, launch, detail, cancel }
+}
\+请接收第 4/10 部分，只回复：已收到第 4/10 部分。

第 4/10 部分
文件：rf-demo-front-sync.diff
文件片段：4/8
+export type DtService = ReturnType<typeof useDt>
diff --git a/rf-demo/src/dts/api.ts b/rf-demo/src/dts/api.ts
new file mode 100644
index 0000000..9b42d60
--- /dev/null
+++ b/rf-demo/src/dts/api.ts
@@ -0,0 +1,108 @@
+import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
+import { PROFILE_NAME, type TaskStatus } from '../data'
+import { track, type Tracked } from '../tracking'
+
+export const dtsApi = '/api/dts/tickets'
+
+export interface DtsTicket {
+  id: string
+  title: string
+  status: string
+  statusName: string
+  flowState: string
+  flowStateName: string
+  severity: string
+  severityName: string
+  product: string
+  version: string
+  url: string
+}
+
+export interface DtsTicketsResponse {
+  tickets: DtsTicket[]
+  total: number
+  page: number
+  pageSize: number
+  filter: string
+}
+
+export function mapDtsStatus(ticket: DtsTicket): TaskStatus {
+  if (ticket.flowState === 'FS99' || ticket.flowState === 'FS01') return '已闭环'
+  if (['DTS001', 'DTS002', 'DTS003'].includes(ticket.status)) return '待分诊'
+  if (['DTS009', 'DTS010'].includes(ticket.status)) return '待验证'
+  return '进行中'
+}
+
+function priorityFor(severity: string) {
+  if (severity === 'Critical') return 4
+  if (severity === 'Major') return 3
+  if (severity === 'Minor') return 2
+  return 1
+}
+
+export function dtsTicketToTask(ticket: DtsTicket): Tracked {
+  const status = mapDtsStatus(ticket)
+  return track({
+    id: ticket.id,
+    type: 'ISS',
+    title: ticket.title || ticket.id,
+    status,
+    domain: ticket.product || 'DTS',
+    stageId: ticket.status || 'DTS',
+    assignee: PROFILE_NAME,
+    updatedAt: ticket.statusName || '',
+    repoPath: '',
+    sshHost: '',
+    linkedPaId: null,
+    spec: `${ticket.statusName || ticket.status} · ${ticket.severityName || ticket.severity || '未分级'} · ${ticket.version || ticket.product || '未填写版本'}`,
+    targetMetrics: [],
+    reviewSnippet: null,
+    timeline: [{
+      time: '',
+      author: 'DTS',
+      tag: ticket.statusName || ticket.status,
+      content: ticket.title || ticket.id,
+    }],
+    remoteUrl: ticket.url,
+    source: 'dts',
+  }, {
+    severity: ticket.severityName || ticket.severity || '一般',
+    version: ticket.version || ticket.product || '',
+    priority: priorityFor(ticket.severity),
+    unread: ticket.flowState === 'FS00',
+  })
+}
+
+export function useDtsTickets(filter = 'myTodos') {
+  const [data, setData] = useState<DtsTicketsResponse>()
+  const [loading, setLoading] = useState(true)
+  const [error, setError] = useState('')
+  const serial = useRef(0)
+
+  const refresh = useCallback(async () => {
+    const current = ++serial.current
+    setLoading(true)
+    try {
+      const response = await fetch(`${dtsApi}?filter=${encodeURIComponent(filter)}`, { cache: 'no-store' })
+      const result = await response.json()
+      if (!response.ok) throw new Error(typeof result.detail === 'string' ? result.detail : 'DTS 问题单获取失败。')
+      if (serial.current === current) {
+        setData(result)
+        setError('')
+      }
+    } catch (exc) {
+      if (serial.current === current) setError(exc instanceof Error ? exc.message : 'DTS 问题单获取失败。')
+    } finally {
+      if (serial.current === current) setLoading(false)
+    }
+  }, [filter])
+
+  useEffect(() => {
+    void refresh()
+    window.addEventListener('focus', refresh)
+    return () => window.removeEventListener('focus', refresh)
+  }, [refresh])
+
+  const tasks = useMemo(() => (data?.tickets ?? []).map(dtsTicketToTask), [data])
+  return { data, tasks, loading, error, refresh }
+}
diff --git a/rf-demo/bridge/dt/__init__.py b/rf-demo/bridge/dt/__init__.py
new file mode 100644
index 0000000..62c9d17
--- /dev/null
+++ b/rf-demo/bridge/dt/__init__.py
@@ -0,0 +1 @@
+"""DT bridge package."""
diff --git a/rf-demo/bridge/dt/runner.py b/rf-demo/bridge/dt/runner.py
new file mode 100644
index 0000000..1d61efa
--- /dev/null
+++ b/rf-demo/bridge/dt/runner.py
@@ -0,0 +1,289 @@
+"""Remote Linux DT runner and GTest JSON conversion."""
+
+import asyncio
+import json
+import os
+import re
+import shlex
+import subprocess
+import time
+from collections import deque
+from pathlib import Path
+
+from .. import runner as base_runner
+
+BRANCH = re.compile(r"^(?!/)(?!.*(?:\.\.|//|\@\{|\s))[A-Za-z0-9._/-]+(?<!/)(?<!\.lock)$")
+MAX_OUTPUT = 8 * 1024 * 1024
+
+
+def validate_branch(branch):
+    branch = (branch or "").strip()
+    if not branch or len(branch) > 200 or not BRANCH.fullmatch(branch):
+        raise ValueError("分支名不合法，请输入 Git 支持的远端分支名。")
+    if branch.startswith("-") or branch.endswith(".lock"):
+        raise ValueError("分支名不合法，请输入 Git 支持的远端分支名。")
+    return branch
+
+
+def ssh_command(host, script, timeout=7200):
+    if not host or any(c.isspace() for c in host) or "@" not in host:
+        raise ValueError("请检查远端 Linux 主机配置。")
+    return ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", host, script], timeout
+
+
+def build_script(code_root, branch, report_path, jobs=8):
+    root = str(code_root)
+    if not root.startswith("/") or ".." in root.split("/"):
+        raise ValueError("请检查远端代码根目录配置。")
+    branch = validate_branch(branch)
+    report = str(report_path)
+    if not report.startswith("/tmp/") or ".." in report.split("/"):
+        raise ValueError("远端报告路径不合法。")
+    test_dir = shlex.quote(root + "/Test/dt")
+    return " ".join([
+        "set -eu;",
+        f"cd {test_dir};",
+        'test "$(git rev-parse --abbrev-ref HEAD)" = ' + shlex.quote(branch) + ";",
+        "rm -rf build; mkdir build; cd build;",
+        f"cmake .. && make taihang_test -j{int(jobs)};",
+        'test -x ./deplibs/taihang_test;',
+        f"./deplibs/taihang_test --gtest_output=json:{shlex.quote(report)}",
+    ])
+
+
+def _case_status(item):
+    failures = item.get("failures") or []
+    if failures or item.get("result") == "FAILED":
+        return "failed"
+    if item.get("result") == "SKIPPED" or item.get("status") == "NOTRUN":
+        return "skipped"
+    return "passed"
+
+
+def _ms(value):
+    try:
+        return max(0, int(round(float(value) * 1000)))
+    except (TypeError, ValueError):
+        return 0
+
+
+def parse_gtest_report(raw, *, run_id, project, branch, commit_sha, task_id, started, duration_ms, logs):
+    try:
+        data = json.loads(raw)
+        suites_raw = data["testsuites"]
+        if not isinstance(suites_raw, list):
+            raise TypeError
+    except (ValueError, TypeError, KeyError) as exc:
+        raise ValueError("远端 GTest JSON 报告无效。") from exc
+
+    suites = []
+    cases = []
+    for suite_raw in suites_raw:
+        suite_id = str(suite_raw.get("name") or "dt")
+        suite_cases = []
+        for item in suite_raw.get("testsuite") or []:
+            status = _case_status(item)
+            case_id = f"{suite_id}.{item.get('name', 'unknown')}"
+            failures = item.get("failures") or []
+            failure_text = "\n".join(str(f.get("failure", "")).strip() for f in failures if f.get("failure")).strip()
+            suite_cases.append({
+                "id": case_id,
+                "title": str(item.get("name") or "unnamed"),
+                "suite": suite_id,
+                "kind": "normal",
+                "status": status,
+                "duration_ms": _ms(item.get("time")),
+                "file": f"Test/dt/{suite_id}.cpp",
+                "line": 0,
+                "ac_ids": [],
+                "cp_ids": [],
+                "chip": "remote-linux",
+                "precondition": "远端 Linux 环境编译 taihang_test。",
+                "trigger": f"执行 GTest 用例 {case_id}。",
+                "expected": "测试断言全部通过。",
+                "actual": failure_text if status == "failed" else ("测试通过。" if status == "passed" else "按 GTest 策略跳过。"),
+                "observation": f"{case_id} GTest result",
+                "log_excerpt": failure_text or None,
+            })
+        counts = {status: sum(c["status"] == status for c in suite_cases) for status in ("passed", "failed", "skipped")}
+        if not suite_cases:
+            counts = {
+                "passed": max(0, int(suite_raw.get("tests", 0)) - int(suite_raw.get("failures", 0))),
+                "failed": max(0, int(suite_raw.get("failures", 0))),
+                "skipped": 0,
+            }
+        suites.append({
+            "id": suite_id,
+            "label": suite_id,
+            "module": "Test/dt",
+            "chips": ["remote-linux"],
+            "duration_ms": _ms(suite_raw.get("time")),
+            **counts,
+        })
+        cases.extend(suite_cases)
+
+    passed = sum(s["passed"] for s in suites)
+    failed = sum(s["failed"] for s in suites)

请接收第 5/10 部分，只回复：已收到第 5/10 部分。

第 5/10 部分
文件：rf-demo-front-sync.diff
文件片段：5/8
+    skipped = sum(s["skipped"] for s in suites)
+    total = passed + failed + skipped
+    if total <= 0:
+        raise ValueError("远端 DT 未执行任何用例。")
+    verdict = "PASS" if failed == 0 else "BLOCK"
+    summary = f"远端 Linux 执行 {total} 条 DT 用例，{passed} 条通过，{failed} 条失败，{skipped} 条跳过。"
+    rules = [
+        {"id": "R1", "label": "DT 用例零失败", "actual": f"{passed} 通过 / {failed} 失败 / {skipped} 跳过", "threshold": "0 失败", "passed": failed == 0, "blocking": True, "note": "taihang_test 全量 GTest 回归结果"},
+        {"id": "R2", "label": "增量行覆盖率", "actual": "未采集", "threshold": "不阻断", "passed": True, "blocking": False, "note": "当前 GTest JSON 不包含覆盖率数据，覆盖率门禁待接入 gcov。"},
+        {"id": "R3", "label": "增量分支覆盖率", "actual": "未采集", "threshold": "不阻断", "passed": True, "blocking": False, "note": "当前 GTest JSON 不包含覆盖率数据，覆盖率门禁待接入 gcov。"},
+        {"id": "R4", "label": "远端 Linux 构建与回归", "actual": "taihang_test 构建并执行", "threshold": "构建成功且可执行", "passed": True, "blocking": True, "note": "clean build 后执行 Test/dt/build/deplibs/taihang_test"},
+    ]
+    return {
+        "id": run_id,
+        "task_id": task_id,
+        "project": project,
+        "title": f"{branch} · 全量 DT 回归",
+        "branch": branch,
+        "commit_sha": commit_sha,
+        "suite": "full",
+        "verdict": verdict,
+        "summary": summary,
+        "started": started,
+        "duration_ms": max(1, int(duration_ms)),
+        "chips": ["remote-linux"],
+        "suites": suites,
+        "rules": rules,
+        "cases": cases,
+        "coverage": [],
+        "logs": logs,
+    }
+
+
+def remote_failure_report(*, run_id, project, branch, commit_sha, started, duration_ms, message, tail):
+    message = " ".join((message or "远端构建或执行失败。").split())[:500]
+    is_crash = any("segmentation fault" in line.lower() for line in tail)
+    title = "taihang_test 进程段错误" if is_crash else "远端构建或执行失败"
+    logs = [
+        {"time": time.strftime("%H:%M:%S"), "level": "ERROR", "stage": "远端执行", "message": title},
+        *[
+            {"time": time.strftime("%H:%M:%S"), "level": "ERROR" if "fail" in line.lower() or "error" in line.lower() else "INFO", "stage": "远端输出", "message": line[:1000]}
+            for line in tail[-50:]
+        ],
+    ]
+    return {
+        "id": run_id,
+        "task_id": "",
+        "project": project,
+        "title": f"{branch} · {title}",
+        "branch": branch,
+        "commit_sha": commit_sha,
+        "suite": "full",
+        "verdict": "BLOCK",
+        "summary": f"{title}，未生成 GTest JSON 报告，本次 DT 门禁阻断。原因：{message}",
+        "started": started,
+        "duration_ms": max(1, int(duration_ms)),
+        "chips": ["remote-linux"],
+        "suites": [{
+            "id": "RemoteExecution", "label": "远端执行", "module": "Test/dt",
+            "chips": ["remote-linux"], "duration_ms": max(1, int(duration_ms)),
+            "passed": 0, "failed": 1, "skipped": 0,
+        }],
+        "rules": [
+            {"id": "R1", "label": "DT 用例零失败", "actual": "0 通过 / 1 失败 / 0 跳过", "threshold": "0 失败", "passed": False, "blocking": True, "note": "远端执行异常中断，无法确认用例结果。"},
+            {"id": "R2", "label": "增量行覆盖率", "actual": "未采集", "threshold": "不阻断", "passed": True, "blocking": False, "note": "当前 GTest JSON 不包含覆盖率数据，覆盖率门禁待接入 gcov。"},
+            {"id": "R3", "label": "增量分支覆盖率", "actual": "未采集", "threshold": "不阻断", "passed": True, "blocking": False, "note": "当前 GTest JSON 不包含覆盖率数据，覆盖率门禁待接入 gcov。"},
+            {"id": "R4", "label": "远端 Linux 构建与回归", "actual": title, "threshold": "构建成功且可执行", "passed": False, "blocking": True, "note": message},
+        ],
+        "cases": [{
+            "id": "RemoteExecution.AbnormalExit", "title": title, "suite": "RemoteExecution",
+            "kind": "abnormal", "status": "failed", "duration_ms": max(1, int(duration_ms)),
+            "file": "Test/dt/build", "line": 0, "ac_ids": [], "cp_ids": [],
+            "chip": "remote-linux", "precondition": "远端 Linux 环境编译 taihang_test。",
+            "trigger": "clean build 后执行 Test/dt/build/deplibs/taihang_test。",
+            "expected": "taihang_test 正常结束并生成 GTest JSON 报告。",
+            "actual": message,
+            "observation": "远端进程退出码与最后输出",
+            "log_excerpt": "\n".join(tail[-50:]) or None,
+        }],
+        "coverage": [],
+        "logs": logs,
+    }
+
+
+async def remote_capture(host, script, log=None, timeout=7200):
+    command, timeout = ssh_command(host, script, timeout)
+    proc = await asyncio.create_subprocess_exec(
+        *command, cwd=str(Path(__file__).parents[2]), env=base_runner.env(),
+        start_new_session=os.name != "nt", stdin=subprocess.DEVNULL,
+        stdout=subprocess.PIPE, stderr=subprocess.PIPE, limit=MAX_OUTPUT,
+    )
+    tail = deque(maxlen=200)
+    try:
+        assert proc.stdout is not None and proc.stderr is not None
+
+        async def drain(stream):
+            chunks = []
+            size = 0
+            async for raw in stream:
+                size += len(raw)
+                if size > MAX_OUTPUT:
+                    raise ValueError("远端输出超过大小限制。")
+                chunks.append(raw)
+                line = raw.decode("utf-8", "replace").strip()
+                if line:
+                    tail.append(line[:1000])
+                    if log and any(word in line.lower() for word in ("cmake", "make", "test", "fail")):
+                        log(line[:1000])
+            return b"".join(chunks)
+
+        async with asyncio.timeout(timeout):
+            out, err = await asyncio.gather(drain(proc.stdout), drain(proc.stderr))
+            code = await proc.wait()
+        return code, out.decode("utf-8", "replace"), err.decode("utf-8", "replace"), list(tail)
+    finally:
+        await base_runner.stop(proc)
+
+
+async def run_remote_dt(host, code_root, branch, run_id, log=lambda stage: None):
+    branch = validate_branch(branch)
+    report_path = f"/tmp/frontier-dt-{run_id.removeprefix('dt-')}.json"
+    log("连接远端 Linux 并校验当前分支")
+    check = (
+        f"set -eu; cd {shlex.quote(str(code_root))}; "
+        f"git rev-parse --verify --quiet {shlex.quote(branch)}^{{commit}} >/dev/null; "
+        'printf "commit=%s\\n" "$(git rev-parse HEAD)"'
+    )
+    code, out, err, tail = await remote_capture(host, check, timeout=60)
+    if code != 0:
+        raise ValueError("远端分支不存在，或远端代码目录不可用。")
+    commit = next((line.split("=", 1)[1].strip() for line in out.splitlines() if line.startswith("commit=")), "")
+    if not re.fullmatch(r"[0-9a-f]{40}", commit):
+        raise ValueError("无法读取远端当前提交。")
+
+    log("clean build taihang_test")
+    started = time.monotonic()
+    script = build_script(code_root, branch, report_path)
+    code, out, err, tail = await remote_capture(host, script, log=log, timeout=7200)
+    duration = int((time.monotonic() - started) * 1000)
+
+    code, raw, _, _ = await remote_capture(host, f"cat {shlex.quote(report_path)}", timeout=60)
+    if code == 0 and raw.strip():
+        log("读取 GTest JSON 门禁结果")
+    else:
+        message = next((line for line in reversed(err.splitlines()) if line.strip()), "远端没有生成 GTest JSON 报告。")
+        log("远端执行异常，生成阻断报告")
+        return remote_failure_report(
+            run_id=run_id, project=branch, branch=branch, commit_sha=commit,
+            started=int(time.time() * 1000 - duration), duration_ms=duration,
+            message=message, tail=tail,
+        )
+    base_log_time = time.strftime("%H:%M:%S")
+    logs = [
+        {"time": base_log_time, "level": "INFO", "stage": "远端执行", "message": f"{branch} @ {commit[:8]} · clean build taihang_test"},
+        *[
+            {"time": base_log_time, "level": "ERROR" if "fail" in line.lower() else "INFO", "stage": "远端输出", "message": line}
+            for line in tail[-30:]
+        ],
+    ]
+    return parse_gtest_report(
+        raw, run_id=run_id, project=branch, branch=branch, commit_sha=commit,
+        task_id="", started=int(time.time() * 1000 - duration), duration_ms=duration, logs=logs,
+    )
diff --git a/rf-demo/bridge/dt/service.py b/rf-demo/bridge/dt/service.py
new file mode 100644
index 0000000..44d341f
--- /dev/null
+++ b/rf-demo/bridge/dt/service.py
@@ -0,0 +1,192 @@
+"""DT gate state store and FastAPI router backed by the remote Linux runner."""
+
+import asyncio
+import json
+import sqlite3
+import uuid
+from contextlib import asynccontextmanager
+from pathlib import Path
+from typing import Literal
+
+from fastapi import APIRouter, HTTPException, Request
+from fastapi.responses import StreamingResponse
+from pydantic import BaseModel, ConfigDict, Field
+
+from . import runner as dt_runner
+
+
+def now():
+    import time
+    return int(time.time() * 1000)
+
+
+class DtInput(BaseModel):
+    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
+
+
请接收第 6/10 部分，只回复：已收到第 6/10 部分。

第 6/10 部分
文件：rf-demo-front-sync.diff
文件片段：6/8
+class StartDt(DtInput):
\+    project: str = Field(min_length=1, max_length=256)
\+    branch: str = Field(min_length=1, max_length=200)
\+    task_id: str = Field(default="", max_length=80)
\+
\+
+DEFAULT_REMOTE = {
\+    "host": "user@192.0.2.10",
\+    "code_root": "/work/remote-repo",
+}
\+
\+
+class DtStore:
\+    def \_\_init\_\_(self, home, config):
\+        self.home = Path(home).resolve()
\+        self.home.mkdir(mode=0o700, parents=True, exist_ok=True)
\+        self.db = sqlite3.connect(self.home / "dt.sqlite")
\+        self.db.execute("CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, data TEXT)")
\+        self.remotes = config.get("dt", {})
\+        self.projects = list(config.get("projects", {}))
\+        self.jobs = {}
\+        self.version = 0
\+        for run in self.all():
\+            if run.get("status") == "running":
\+                self.save(run, status="failed", stage="执行中断", error="本地服务曾中断，请重新执行 DT。", ended=now())
\+
\+    def close(self):
\+        self.db.close()
\+
\+    def save(self, run, report=None):
\+        if report is not None:
\+            run["report"] = report
\+        with self.db:
\+            self.db.execute("INSERT OR REPLACE INTO runs VALUES(?,?)", (run["id"], json.dumps(run, ensure_ascii=False)))
\+        self.version += 1
\+
\+    def all(self):
\+        rows = [json.loads(row[0]) for row in self.db.execute("SELECT data FROM runs ORDER BY rowid DESC")]
\+        return sorted(rows, key=lambda item: item.get("started", 0), reverse=True)[:20]
\+
\+    def get(self, uid):
\+        row = self.db.execute("SELECT data FROM runs WHERE id=?", (uid,)).fetchone()
\+        if not row:
\+            raise HTTPException(404, "找不到这次 DT 门禁记录。")
\+        return json.loads(row[0])
\+
\+    def summary(self, run):
\+        report = run.get("report")
\+        stats = run.get("stats") or ({"passed": 0, "failed": 0, "skipped": 0, "total": 0} if not report else None)
\+        if report:
\+            stats = {
\+                "passed": sum(s["passed"] for s in report["suites"]),
\+                "failed": sum(s["failed"] for s in report["suites"]),
\+                "skipped": sum(s["skipped"] for s in report["suites"]),
\+                "total": sum(s["passed"] + s["failed"] + s["skipped"] for s in report["suites"]),
\+                "verdict": report["verdict"],
\+                "commit_sha": report["commit_sha"],
\+            }
\+        return {
\+            "id": run["id"], "project": run.get("project", ""), "branch": run.get("branch", ""),
\+            "task_id": run.get("task_id", ""), "status": run.get("status", ""), "stage": run.get("stage", ""),
\+            "error": run.get("error", ""), "started": run.get("started", 0), "ended": run.get("ended"),
\+            "duration_ms": run.get("duration_ms", 0), "stats": stats,
\+        }
\+
\+    def snapshot(self):
\+        projects = {}
\+        for project in self.projects:
\+            remote = self.remote(project)
\+            projects[project] = {"available": bool(remote), "host": remote.get("host", "") if remote else ""}
\+        return {"projects": projects, "runs": [self.summary(run) for run in self.all()]}
\+
\+    def remote(self, project):
\+        return self.remotes.get(project) or (DEFAULT_REMOTE if project == "WN_MARP/WN_RU_27B/WN_RU_DPD" else None)
\+
\+    async def launch(self, body):
\+        remote = self.remote(body.project)
\+        if not remote:
\+            raise HTTPException(400, "本地服务尚未配置这个项目的远端 DT 环境。")
\+        try:
\+            branch = dt_runner.validate_branch(body.branch)
\+        except ValueError as exc:
\+            raise HTTPException(400, str(exc)) from exc
\+        uid = "dt-" + uuid.uuid4().hex
\+        run = {
\+            "schema_version": "dt.v1", "id": uid, "project": body.project, "branch": branch,
\+            "task_id": body.task_id, "status": "running", "stage": "连接远端 Linux",
\+            "error": "", "started": now(), "ended": None, "duration_ms": 0,
\+            "stats": None, "report": None,
\+        }
\+        self.save(run)
\+        task = asyncio.create_task(self.\_execute(remote, run))
\+        self.jobs[uid] = task
\+        task.add_done_callback(lambda \_: self.jobs.pop(uid, None))
\+        return {"id": uid}
\+
\+    async def \_execute(self, remote, run):
\+        def log(stage):
\+            if stage != run["stage"]\:
\+                run["stage"] = stage
\+                self.save(run)
\+
\+        try:
\+            report = await dt_runner.run_remote_dt(
\+                remote["host"], remote["code_root"], run["branch"], run["id"], log,
\+            )
\+            stats = self.summary({
\+                "id": run["id"], "project": run["project"], "branch": run["branch"],
\+                "task_id": run["task_id"], "status": "completed", "stage": "门禁完成",
\+                "error": "", "started": run["started"], "ended": now(),
\+                "duration_ms": report["duration_ms"], "report": report,
\+            })["stats"]
\+            run.update(status="completed", stage="门禁完成", ended=now(), duration_ms=report["duration_ms"], stats=stats)
\+            if run["task_id"]\:
\+                report["task_id"] = run["task_id"]
\+            self.save(run, report)
\+        except asyncio.CancelledError:
\+            run.update(status="cancelled", stage="已停止", error="已手动停止 DT。", ended=now())
\+            self.save(run)
\+        except Exception as exc:
\+            message = str(exc) or "远端 DT 执行失败。"
\+            run.update(status="failed", stage="执行失败", error=message[:1000], ended=now())
\+            self.save(run)
\+
\+    async def cancel(self, uid):
\+        job = self.jobs.get(uid)
\+        if job and not job.done():
\+            job.cancel()
\+            await asyncio.gather(job, return_exceptions=True)
\+
\+
+def router():
\+    api = APIRouter(prefix="/api/dt")
\+
\+    @api.get("")
\+    async def snapshot(request: Request):
\+        return request.app.state.dt.snapshot()
\+
\+    @api.get("/events")
\+    async def events(request: Request):
\+        async def stream():
\+            store = request.app.state.dt
\+            version = -1
\+            while True:
\+                if version != store.version:
\+                    version = store.version
\+                    yield "data: " + json.dumps(store.snapshot(), ensure_ascii=False) + "\n\n"
\+                if not store.jobs and version == store.version:
\+                    break
\+                await asyncio.sleep(0.35)
\+        return StreamingResponse(stream(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"})
\+
\+    @api.post("")
\+    async def launch(request: Request, body: StartDt):
\+        return await request.app.state.dt.launch(body)
\+
\+    @api.get("/{uid}")
\+    async def detail(request: Request, uid: str):
\+        return request.app.state.dt.get(uid)
\+
\+    @api.post("/{uid}/cancel")
\+    async def cancel(request: Request, uid: str):
\+        await request.app.state.dt.cancel(uid)
\+        return request.app.state.dt.snapshot()
\+
\+    return api
diff --git a/rf-demo/bridge/dts/\_\_init\_\_.py b/rf-demo/bridge/dts/\_\_init\_\_.py
new file mode 100644
index 0000000..c299f6b
\--- /dev/null
+++ b/rf-demo/bridge/dts/\_\_init\_\_.py
@@ -0,0 +1,2 @@
+"""DTS MCP bridge package."""
\+
diff --git a/rf-demo/bridge/dts/service.py b/rf-demo/bridge/dts/service.py
new file mode 100644
index 0000000..74d06c3
\--- /dev/null
+++ b/rf-demo/bridge/dts/service.py
@@ -0,0 +1,150 @@
+"""FastAPI router that proxies DTS ticket queries to the DTS MCP gateway."""
\+
+import asyncio
+import json
+import os
+import urllib.error
+import urllib.request
+from typing import Literal
\+
+from fastapi import APIRouter, HTTPException, Query
\+
\+
+DEFAULT_DTS_MCP_URL = "[https://mcp-gateway.example.com/mcp/dts](https://mcp-gateway.example.com/mcp/dts)"
\+
+FIELDS = [
\+    "dtsBizNo",
\+    "briefDesc",
\+    "dtsStatus",
\+    "dtsStatusName",
\+    "flowState",
\+    "flowStateName",
\+    "serverityNo",
\+    "serverityNoName",
\+    "sProdNoName",
\+    "sProdRNoName",
\+    "outerLinkUrl",
+]
\+
+FILTERS = {
\+    "myTodos": "myTodos",
\+    "myCreate": "myCreate",
\+    "myProcessed": "myProcessed",
\+    "myFollowed": "myFollowed",
\+    "ccToMe": "ccToMe",
\+    "myOverdue": "myOverdue",
+}
\+
\+
+class DtsMcpClient:
\+    def \_\_init\_\_(self):
\+        self.url = os.getenv("DTS_MCP_URL", DEFAULT_DTS_MCP_URL).rstrip("/")
\+        self.token = os.getenv("DTS_MCP_X_AUTH_TOKEN", "")
\+        self.cookie = os.getenv("DTS_MCP_COOKIE", "")
\+
\+    def \_headers(self):
\+        if not self.token:
\+            raise HTTPException(503, "未配置 DTS_MCP_X_AUTH_TOKEN，请先执行 get_sso_token.ps1。")
\+        headers = {
\+            "Content-Type": "application/json",
\+            "Accept": "application/json, text/event-stream",
\+            "MCP-Protocol-Version": "2025-03-26",

请接收第 7/10 部分，只回复：已收到第 7/10 部分。

第 7/10 部分
文件：rf-demo-front-sync.diff
文件片段：7/8
\+            "x-auth-token": self.token,
\+        }
\+        if self.cookie:
\+            headers["cookie"] = self.cookie
\+        return headers
\+
\+    def \_call(self, tool, arguments):
\+        payload = json.dumps(
\+            {
\+                "jsonrpc": "2.0",
\+                "id": 1,
\+                "method": "tools/call",
\+                "params": {"name": tool, "arguments": arguments},
\+            },
\+            ensure_ascii=False,
\+        ).encode("utf-8")
\+        request = urllib.request.Request(self.url, data=payload, headers=self.\_headers(), method="POST")
\+        try:
\+            with urllib.request.urlopen(request, timeout=20) as response:
\+                outer = json.loads(response.read().decode("utf-8"))
\+        except urllib.error.HTTPError as exc:
\+            raise HTTPException(502, f"DTS MCP 网关返回 HTTP {exc.code}。") from exc
\+        except (urllib.error.URLError, TimeoutError) as exc:
\+            raise HTTPException(502, "无法连接 DTS MCP 网关。") from exc
\+        except (ValueError, KeyError) as exc:
\+            raise HTTPException(502, "DTS MCP 返回格式异常。") from exc
\+
\+        if outer.get("error"):
\+            raise HTTPException(502, outer["error"].get("message", "DTS MCP 调用失败。"))
\+        try:
\+            text = outer["result"]["content"][0]["text"]
\+            inner = json.loads(text)
\+        except (KeyError, IndexError, TypeError, ValueError) as exc:
\+            raise HTTPException(502, "DTS MCP 未返回有效问题单数据。") from exc
\+        if inner.get("status") != "success":
\+            raise HTTPException(502, inner.get("error") or "DTS 问题单查询失败。")
\+        return inner.get("result") or {}
\+
\+    async def tickets(self, page, page_size, filter_id, brief):
\+        arguments = {
\+            "arg0": page,
\+            "arg1": page_size,
\+            "arg2": "",
\+            "arg3": "PBI",
\+            "arg4": FILTERS[filter_id],
\+            "arg5": "",
\+            "arg6": brief,
\+            "arg7": [],
\+            "arg8": [],
\+            "arg9": [],
\+            "arg10": False,
\+            "arg11": FIELDS,
\+            "arg12": [],
\+            "arg13": [],
\+            "arg14": True,
\+            "arg15": True,
\+        }
\+        result = await asyncio.to_thread(self.\_call, "listByVersionAndHead", arguments)
\+        rows = result.get("datas") or []
\+        tickets = [
\+            {
\+                "id": row\.get("dtsBizNo", ""),
\+                "title": row\.get("briefDesc", ""),
\+                "status": row\.get("dtsStatus", ""),
\+                "statusName": row\.get("dtsStatusName", ""),
\+                "flowState": row\.get("flowState", ""),
\+                "flowStateName": row\.get("flowStateName", ""),
\+                "severity": row\.get("serverityNo", ""),
\+                "severityName": row\.get("serverityNoName", ""),
\+                "product": row\.get("sProdNoName") or "",
\+                "version": row\.get("sProdRNoName") or "",
\+                "url": row\.get("outerLinkUrl") or "",
\+            }
\+            for row in rows
\+            if row\.get("dtsBizNo")
\+        ]
\+        return {
\+            "tickets": tickets,
\+            "total": result.get("total", len(tickets)),
\+            "page": page,
\+            "pageSize": page_size,
\+            "filter": filter_id,
\+        }
\+
\+
+def router():
\+    api = APIRouter(prefix="/api/dts")
\+    client = DtsMcpClient()
\+
\+    @api.get("/tickets")
\+    async def tickets(
\+        page: int = Query(1, ge=1, le=100),
\+        page_size: int = Query(20, ge=1, le=200),
\+        filter: Literal["myTodos", "myCreate", "myProcessed", "myFollowed", "ccToMe", "myOverdue"] = "myTodos",
\+        brief: str = Query("", max_length=200),
\+    ):
\+        return await client.tickets(page, page_size, filter, brief.strip())
\+
\+    return api
diff --git a/rf-demo/bridge/graphify/force_cluster.py b/rf-demo/bridge/graphify/force_cluster.py
new file mode 100644
index 0000000..e5be75a
\--- /dev/null
+++ b/rf-demo/bridge/graphify/force_cluster.py
@@ -0,0 +1,30 @@
+from \_\_future\_\_ import annotations
\+
+import sys
+from pathlib import Path
\+
+from graphify import export
\+
\+
+\_original_to_json = export.to_json
\+
\+
+def \_force_to_json(\*args, \*\*kwargs):
\+    kwargs["force"] = True
\+    return \_original_to_json(\*args, \*\*kwargs)
\+
\+
+export.to_json = \_force_to_json
\+
\+
+if len(sys.argv) < 2:
\+    raise SystemExit("usage: force_cluster.py \<run-folder> [cluster-only args...]")
\+
+run_folder = Path(sys.argv[1]).resolve()
+cluster_args = sys.argv[2:]
+sys.argv = ["graphify", "cluster-only", str(run_folder), \*cluster_args]
\+
+from graphify.cli import dispatch_command
\+
\+
+dispatch_command("cluster-only")
diff --git a/rf-demo/tests/dt-frontend-backend.test.mjs b/rf-demo/tests/dt-frontend-backend.test.mjs
new file mode 100644
index 0000000..ec2a70f
\--- /dev/null
+++ b/rf-demo/tests/dt-frontend-backend.test.mjs
@@ -0,0 +1,26 @@
+import test from 'node:test';
+import assert from 'node:assert/strict';
+import { readFileSync } from 'node:fs';
+import { fileURLToPath } from 'node:url';
+import path from 'node:path';
\+
+const here = path.dirname(fileURLToPath(import.meta.url));
+const read = file => readFileSync(path.resolve(here, file), 'utf8');
\+
+test('DT 基线：前端必须真实调用后端 /api/dt，而不是本地模拟', () => {
\+  const page = read('../src/dt/DtPage.tsx');
\+  assert.match(page, /useDt\\(\\)/);
\+  assert.match(page, /await dt\\.launch\\(/);
\+  assert.doesNotMatch(page, /buildSimulatedReport\\(/);
+});
\+
+test('DT 基线：前端 API 层必须指向后端 /api/dt', () => {
\+  const api = read('../src/dt/api.ts');
\+  assert.match(api, /export const dtApi = '\\/api\\/dt'/);
\+  assert.match(api, /fetch\\(dtApi \\+/);
+});
\+
+test('DT 基线：Vite 必须把 /api/dt 代理到后端', () => {
\+  const vite = read('../vite.config.ts');
\+  assert.match(vite, /dt/);
+});
diff --git a/rf-demo/tests/test_dt.py b/rf-demo/tests/test_dt.py
new file mode 100644
index 0000000..6258729
\--- /dev/null
+++ b/rf-demo/tests/test_dt.py
@@ -0,0 +1,134 @@
+import asyncio
+import json
+import tempfile
+import unittest
+from contextlib import ExitStack
+from pathlib import Path
+from unittest.mock import patch
\+
+from fastapi.testclient import TestClient
\+
+from bridge.dt import runner as dt_runner
+from bridge.service import create_app
\+
+PROJECT = "WN_MARP/WN_RU_27B/WN_RU_DPD"
+HEADERS = {"X-Frontier": "dt"}
+API = "/api/dt"
\+
\+
+GTEST = {
\+    "tests": 2,
\+    "failures": 1,
\+    "disabled": 0,
\+    "errors": 0,
\+    "testsuites": [{
\+        "name": "DpdBasic",
\+        "tests": 2,
\+        "failures": 1,
\+        "disabled": 0,
\+        "errors": 0,
\+        "time": "0.02",
\+        "testsuite": [
\+            {"name": "Pass", "status": "RUN", "result": "COMPLETED", "time": "0.01", "classname": "DpdBasic"},
\+            {"name": "Fail", "status": "RUN", "result": "COMPLETED", "time": "0.01", "classname": "DpdBasic",
\+             "failures": [{"failure": "expected 1, got 2", "type": ""}]},
\+        ],
\+    }],
+}
\+
\+
+class DtBridgeTest(unittest.TestCase):
\+    def setUp(self):
\+        scope = ExitStack()
\+        self.addCleanup(scope.close)
\+        self.root = Path(scope.enter_context(tempfile.TemporaryDirectory()))
\+        config = {
\+            "host": "codehub.example.com",
\+            "projects": {PROJECT: {"repo_path": str(self.root / "repo")}},
\+            "dt": {PROJECT: {"host": "root@127.0.0.1", "code_root": "/usr1/code"}},
\+        }
\+        self.app = create_app(self.root / ".review", config, dt_home=self.root / ".dt")
\+        self.client = scope.enter_context(TestClient(self.app, base_url="[http://127.0.0.1:8765](http://127.0.0.1:8765)"))
\+
\+    def wait(self):
\+        with self.client.stream("GET", API + "/events") as stream:
\+            rows = [json.loads(line[6:]) for line in stream.iter_lines() if line.startswith("data: ")]
\+        return rows[-1]
\+
\+    def test_validates_branch_and_build_script_boundaries(self):
\+        with self.assertRaises(ValueError):
\+            dt_runner.validate_branch("../evil")
\+        with self.assertRaises(ValueError):
\+            dt_runner.validate_branch("a;rm -rf /")
\+        self.assertEqual(dt_runner.validate_branch(" feature/a "), "feature/a")
\+        script = dt_runner.build_script(
\+            "/usr1/code", "feature/a", "/tmp/frontier-dt-x.json",
\+        )
\+        self.assertIn('test "$(git rev-parse --abbrev-ref HEAD)" = feature/a', script)
\+        self.assertIn("make taihang_test -j8", script)
\+        self.assertIn("--gtest_output=json:/tmp/frontier-dt-x.json", script)
\+
\+    def test_converts_gtest_json_to_dt_gate_report(self):
\+        report = dt_runner.parse_gtest_report(
\+            json.dumps(GTEST), run_id="dt-test", project=PROJECT,
\+            branch="feature/a", commit_sha="a" \* 40, task_id="", started=1,
\+            duration_ms=200, logs=[],

请接收第 8/10 部分，只回复：已收到第 8/10 部分。

第 8/10 部分
文件：rf-demo-front-sync.diff
文件片段：8/8
+        )
+        self.assertEqual(report["verdict"], "BLOCK")
+        self.assertEqual(report["suites"][0]["passed"], 1)
+        self.assertEqual(report["suites"][0]["failed"], 1)
+        self.assertEqual(report["cases"][1]["status"], "failed")
+        self.assertIn("expected 1, got 2", report["cases"][1]["actual"])
+
+    def test_converts_remote_crash_to_gate_report(self):
+        async def fake_capture(host, script, log=None, timeout=7200):
+            if "--gtest_output" in script:
+                crash = "bash: line 1: 123 Segmentation fault (core dumped) ./deplibs/taihang_test"
+                return 139, "", crash, [crash]
+            if "git rev-parse" in script:
+                return 0, "commit=" + "a" * 40, "", []
+            if script.startswith("cat "):
+                return 1, "", "No such file or directory", []
+            return 0, "", "", []
+
+        async def run():
+            with patch.object(dt_runner, "remote_capture", fake_capture):
+                return await dt_runner.run_remote_dt(
+                    "root@127.0.0.1", "/usr1/code", "feature/a", "dt-crash",
+                )
+
+        report = asyncio.run(run())
+        self.assertEqual(report["verdict"], "BLOCK")
+        self.assertEqual(report["summary"], "taihang_test 进程段错误，未生成 GTest JSON 报告，本次 DT 门禁阻断。原因：bash: line 1: 123 Segmentation fault (core dumped) ./deplibs/taihang_test")
+        self.assertEqual(report["cases"][0]["id"], "RemoteExecution.AbnormalExit")
+        self.assertEqual(report["cases"][0]["status"], "failed")
+        self.assertIn("Segmentation fault", report["cases"][0]["log_excerpt"])
+
+    def test_launches_remote_dt_and_returns_report(self):
+        async def fake_run(host, code_root, branch, run_id, log=lambda stage: None):
+            self.assertEqual((host, code_root, branch), ("root@127.0.0.1", "/usr1/code", "feature/a"))
+            return dt_runner.parse_gtest_report(
+                json.dumps(GTEST), run_id=run_id, project=PROJECT, branch=branch,
+                commit_sha="b" * 40, task_id="", started=1, duration_ms=20, logs=[],
+            )
+
+        with patch.object(dt_runner, "run_remote_dt", fake_run):
+            res = self.client.post(API, json={"project": PROJECT, "branch": "feature/a"}, headers=HEADERS)
+            self.assertEqual(res.status_code, 200, res.text)
+            uid = res.json()["id"]
+            self.wait()
+
+        detail = self.client.get(f"{API}/{uid}").json()
+        self.assertEqual(detail["status"], "completed")
+        self.assertEqual(detail["report"]["verdict"], "BLOCK")
+        self.assertEqual(detail["stats"]["total"], 2)
+
+    def test_security_and_input_boundaries(self):
+        self.assertEqual(self.client.post(API, json={"project": PROJECT, "branch": "feature/a"}).status_code, 403)
+        self.assertEqual(self.client.post(API, json={"project": "unknown", "branch": "feature/a"}, headers=HEADERS).status_code, 400)
+        self.assertEqual(self.client.post(API, json={"project": PROJECT, "branch": "../bad"}, headers=HEADERS).status_code, 400)
+        self.assertEqual(self.client.post(API, json={"project": PROJECT, "branch": "feature/a", "extra": 1}, headers=HEADERS).status_code, 422)
+
+
+if __name__ == "__main__":
+    unittest.main()

请接收第 9/10 部分，只回复：已收到第 9/10 部分。

第 9/10 部分
文件：rf-demo-front-sync.md
文件片段：1/2
# rf-demo 前端异地同步 diff 说明

## 对比对象

- 本地工程：`E:\example\rf-project`
- 异地前端：`E:\example\remote\front`
- 对比范围：`rf-demo/src`、`rf-demo/bridge`、`rf-demo/tests`、`rf-demo/scripts`、`rf-demo/public`、`vite.config.ts`、`package.json`、`index.html`
- 对比时间：2026-12-19

## 结论摘要

异地前端整体落后于本地工程，主要集中在 DT/DTS 真实执行链路上。

| 类别 | 差异 |
|---|---|
| 前端 DT | 本地已改为真实调用 `/api/dt`，异地仍是 `buildSimulatedReport()` 模拟执行 |
| 前端 DTS | 本地新增 `src/dts/api.ts`，异地完全缺失 |
| 后端桥接 | 本地新增 `bridge/dt`、`bridge/dts`，异地完全缺失 |
| 路由注册 | 本地 `bridge/service.py` 已挂载 DT/DTS 路由，异地未挂载 |
| Vite 代理 | 本地代理了 `/api/dt` 和 `/api/dts`，异地只代理 `/api/dts` |
| 测试 | 本地新增 DT 前后端基线测试，异地缺失 |

如果异地前端要补齐“DT 真实执行 + DTS 问题单展示”，不需要复制工程文件；直接把 `rf-demo-front-sync.diff` 的完整内容发给对方，让对方按 diff 应用即可。

## 交付物

- 纯 diff 文件：`rf-demo-front-sync.diff`
- 格式：标准 `git diff` 输出，包含修改文件和新增文件
- 路径基准：diff 中的路径均为 `rf-demo/...`
- 应用位置：在异地 `front` 目录下执行（确保该目录内存在 `rf-demo` 子目录）

应用方式：

```bash
git apply --check rf-demo-front-sync.diff
git apply rf-demo-front-sync.diff
```

如果异地 `front` 目录不是 Git 仓库，可以先初始化一个临时提交，或者使用：

```bash
git apply --directory=. --unsafe-paths rf-demo-front-sync.diff
```

以上命令只作为应用 diff 的方式，不要求把本地文件复制过去。

## 1. 需要新增的文件

这些文件在异地前端中不存在，已全部包含在 `rf-demo-front-sync.diff` 中，由新增文件 diff 创建。

```text
rf-demo/src/dt/api.ts
rf-demo/src/dts/api.ts
rf-demo/bridge/dt/__init__.py
rf-demo/bridge/dt/runner.py
rf-demo/bridge/dt/service.py
rf-demo/bridge/dts/__init__.py
rf-demo/bridge/dts/service.py
rf-demo/bridge/graphify/force_cluster.py
rf-demo/tests/dt-frontend-backend.test.mjs
rf-demo/tests/test_dt.py
```

用途如下：

- `src/dt/api.ts`：前端 DT API 客户端，负责调用 `/api/dt`
- `src/dts/api.ts`：前端 DTS 问题单 API 客户端，负责调用 `/api/dts/tickets`
- `bridge/dt/*`：DT 后端服务与远端执行器
- `bridge/dts/*`：DTS 问题单后端服务
- `bridge/graphify/force_cluster.py`：graphify cluster-only 模式的强制导出入口
- `tests/dt-frontend-backend.test.mjs`：DT 前后端基线测试，防止前端退回模拟执行
- `tests/test_dt.py`：DT 后端单测

## 2. 需要修改的文件

### 2.1 `src/dt/DtPage.tsx`

异地版本仍在本地构造模拟报告：

```diff
-import { useMemo, useRef, useState, type FormEvent } from 'react'
+import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
 
 import { DtGateTrace } from './DtGateTrace'
+import { useDt } from './api'
 import {
   CHIP_TARGETS, KIND_LABELS, STATUS_LABELS, SUITE_LABELS, VERDICT_LABELS,
-  buildSimulatedReport, evaluateGate, loadDtReports, renderDtMarkdown, reproCommand,
+  evaluateGate, loadDtReports, renderDtMarkdown, reproCommand,
   sampleBlockedDt, samplePassedDt, saveDtReports,
   type DtCaseResult, type DtChipTarget, type DtGateReport, type DtSuite,
 } from './model'
```

表单提交从“本地生成报告”改为“调用后端启动真实 DT”：

```diff
-function submit(e: FormEvent) {
+async function submit(e: FormEvent) {
   e.preventDefault()
-  if (!branch.trim()) return
-  const id = 'dt-' + Date.now().toString(36)
-  const report = buildSimulatedReport({
-    id,
-    branch: branch.trim(),
-    suite,
-    chipTarget,
-    task: selectedTask,
-    simulateFail: outcome === 'auto' ? undefined : outcome === 'block',
-  })
-  onLaunch(report)
+  if (!branch.trim() || launching) return
+  await onLaunch({ project, branch: branch.trim(), task_id: selectedTask?.id || '' })
 }
```

页面状态同步和报告合并也改为从后端拉取：

```diff
-const reports = externalReports ?? localReports
-
-function launch(report: DtGateReport) {
-  const next = [report, ...reports]
-  if (onSaveReports) onSaveReports(next)
-  else setLocalReports(next)
-  saveDtReports(next)
-  location.hash = 'dt/' + report.id
-}
+const dt = useDt()
+const [serverReports, setServerReports] = useState<DtGateReport[]>([])
+const [syncError, setSyncError] = useState('')
+const [launching, setLaunching] = useState(false)
+const [launchError, setLaunchError] = useState('')
+const baseReports = externalReports ?? localReports
+const reports = useMemo(() => mergeReports(serverReports, baseReports), [serverReports, baseReports])
```

如果想让异地前端具备“真实 DT 执行”能力，需要按 diff 完整应用该文件的修改，而不是只改一两个函数。

### 2.2 `src/App.tsx`

本地版本增加了 DTS 问题单同步逻辑：

```diff
+import { useDtsTickets } from './dts/api'
 
+const dts = useDtsTickets()
 
+useEffect(() => {
+  setTasks(prev => {
+    const withoutRemote = prev.filter(t => t.source !== 'dts')
+    return [...dts.tasks, ...withoutRemote]
+  })
+}, [dts.tasks])
```

作用是把 DTS 问题单映射成工作台里的 ISS 任务，并自动合并进任务列表。

### 2.3 `src/data.ts`

本地版本给 `WorkbenchTask` 增加了远端来源字段：

```diff
+remoteUrl?: string;
+source?: 'local' | 'dts';
```

这是 `src/dts/api.ts` 把 DTS 单据转成工作台任务所依赖的类型扩展。

### 2.4 `src/tracking.ts`

本地版本补充了 DTS 示例问题单，并在首次恢复任务时建立 PR 与 ISS 的关联：

```diff
+function dtsExamples() {
+  return [
+    example('ISS',53,'双频单发时 NCGL 参数映射不一致','8211 在 BANDB 1L 场景新增 NCGL 映射，6229 对称路径未同步，需要确认两平台的预期行为。','进行中',
+      '已定位到平台映射差异，等待确认 6229 的配置策略。',{pin:1,priority:4,watch:true,severity:'严重',due:day(),next:'对比 8211 与 6229 的映射表',findings:{复现条件:'双频单发 · BANDB 1L'}}),
+    example('ISS',52,'ET 调压切换后首个窗口统计异常','重配载波后首个平均窗口计数未对齐，需对比前后两次配置。','待分诊',
+      '测试侧已补充配置切换前后的日志。',{priority:3,severity:'严重',unread:true,due:day(1)}),
+    example('ISS',51,'CFR 削峰后 EVM 短时抬升','大带宽切换到双载波后首帧 EVM 抬升，需确认削峰阈值。','待分诊',
+      '新增双载波复现样本。',{priority:2,severity:'一般',unread:true,due:day(3)}),
+    example('ISS',50,'功放回退时 DPD 系数更新超时','降低输入功率后偶发系数更新超时，初步排查反馈采样时序。','进行中',
+      '已排除采样中断丢失，正在核对超时判定。',{priority:3,severity:'一般',due:day(-1),watch:true}),
+    example('ISS',49,'高温重启后 PA 曲线采集失败','高温环境下重启后首次采集参数异常。','待验证',
+      '已修订采集顺序，等待高温回归。',{priority:2,severity:'一般',due:day(4),wait:'测试侧提供高温环境'}),
+    example('ISS',44,'单板切换后残留历史采样','切换单板后清除上一轮采样缓存。','已闭环',
+      '单板连续切换回归通过。',{severity:'一般',priority:1}),
+  ]
+}
```

以及恢复时的关联逻辑：

```diff
-const samples = planExamples().filter(t=>!ids.has(t.id))
+const samples = [...planExamples(), ...dtsExamples()].filter(t=>!ids.has(t.id))
+const pr = samples.find(t=>t.id==='REQ-023')
+const issue = samples.find(t=>t.id==='ISS-052')
+if (pr && issue) { pr.personal.related=[issue.id]; issue.personal.related=[pr.id] }
 return [...restored, ...samples]
```

### 2.5 `bridge/service.py`

本地版本新增了 DT/DTS 服务注册和清理逻辑：

```diff
+from .dt import service as dt_service
+from .dts import service as dts_service
 
-def create_app(home=ROOT / ".review", config=None, sdd_home=None, graphify_home=None, fvtool_home=None):
+def create_app(home=ROOT / ".review", config=None, sdd_home=None, graphify_home=None, dt_home=None, fvtool_home=None):
```

并在应用生命周期里初始化 DT 存储：

```diff
+dt_dir = Path(dt_home) if dt_home is not None else (ROOT / ".dt" if Path(home) == ROOT / ".review" else Path(home).parent / ".dt")
 app.state.fvtool = fv_store = fvtool_service.FvtoolStore(fv_dir)
+app.state.dt = dt_store = dt_service.DtStore(dt_dir, local)
```

关闭时也要释放：

```diff
-jobs = [*store.jobs.values(), *sdd_store.jobs.values(), *gf_store.jobs.values()]
+jobs = [*store.jobs.values(), *sdd_store.jobs.values(), *gf_store.jobs.values(), *dt_store.jobs.values()]
 
+dt_store.close()
```

最后挂载路由：

```diff
 app.include_router(graphify_service.router())
+app.include_router(dt_service.router())
+app.include_router(dts_service.router())
 app.include_router(fvtool_service.router())
```

### 2.6 `bridge/graphify/runner.py`

本地版本增加了本机 uv 工具兜底查找，避免服务进程 PATH 不完整时找不到 graphify CLI：

```diff
-return {"available": True, "command": runner.tool("graphify"), "label": "graphify CLI"}
+cmd = runner.tool("graphify")
+return {"available": True, "command": cmd, "label": "graphify CLI"}
 except ValueError:
-    return {"available": False, "command": None, "label": ""}
+    pass
+local = local_tool_path("graphify")
+if local:
+    return {"available": True, "command": [str(local)], "label": "graphify CLI"}
+return {"available": False, "command": None, "label": ""}
+
+
+def local_tool_path(name):
+    """Find uv-installed tools when the service was started without ~/.local/bin in PATH."""
+    folder = Path.home() / ".local" / "bin"
+    candidate = folder / (name + (".exe" if os.name == "nt" else ""))
+    return candidate if candidate.is_file() else None
```

如果异地前端也需要在 PATH 不完整的环境下识别 graphify CLI，这一段也要同步。

### 2.7 `vite.config.ts`

本地版本把 `/api/dt` 和 `/api/dts` 都加入了代理：

```diff
-'^/api/(?:sdd|reviews|graphify|fvtool)(?:[/?]|$)': localBridge,
+'^/api/(?:sdd|reviews|graphify|fvtool|dts|dt)(?:[/?]|$)': localBridge,
```

这是前端能打到后端服务的关键配置，缺少它时页面会退回 `index.html`，而不是拿到 JSON。

## 3. 测试差异

### 3.1 `tests/dt-graphify.test.mjs`

本地版本把 `/api/dt` 纳入代理测试：

```diff
-test('Vite proxies /api/graphify and /api/fvtool in both server and preview with loopback-only bypass', () => {
+test('Vite proxies /api/dt, /api/graphify and /api/fvtool in both server and preview with loopback-only bypass', () => {
```

并增加断言：

```diff
+assert.ok(new RegExp(matched).test('/api/dt'))
+assert.ok(new RegExp(matched).test('/api/dt/events'))
+assert.ok(!new RegExp(matched).test('/api/dt-other'))
```

### 3.2 `tests/dt-frontend-backend.test.mjs`

本地新增了 DT 前后端基线测试，防止前端又退回模拟执行：

```js
test('DT 基线：前端必须真实调用后端 /api/dt，而不是本地模拟', () => {
  const page = read('../src/dt/DtPage.tsx');
  assert.match(page, /useDt\(\)/);
  assert.match(page, /await dt\.launch\(/);

  这是最后一部分，请接收第 10/10 部分。全部发送完成后，请只回复：已收到全部内容。

第 10/10 部分
文件：rf-demo-front-sync.md
文件片段：2/2
  assert.doesNotMatch(page, /buildSimulatedReport\(/);
});
```

这份测试要求 `DtPage.tsx` 必须使用 `useDt()` 并调用 `dt.launch()`，不能再调用 `buildSimulatedReport()`。

### 3.3 `tests/tracking.test.mjs`

本地版本对 `ISS-052` 的断言从“不存在”改为“存在且有关联关系”：

```diff
-assert.equal(first.find(t=>t.id==='ISS-052'),undefined)
+assert.ok(!first.find(t=>t.id==='ISS-052').personal.related)
```

如果异地前端要同步 `tracking.ts` 的 DTS 示例逻辑，这条测试也要一起改。

## 4. 无需同步的内容

以下文件在两个工程中内容一致：

- `rf-demo/package.json`
- `rf-demo/index.html`
- `rf-demo/public/*`
- `rf-demo/scripts/*`
- `rf-demo/tsconfig*.json`

可以直接以本地版本为准，不需要额外处理。

## 5. 建议的同步顺序

1. 先应用新增文件 diff，尤其是 `src/dt/api.ts`、`src/dts/api.ts`、`bridge/dt/*`、`bridge/dts/*`。
2. 应用 `src/dt/DtPage.tsx` 的修改，确保真实执行链路生效。
3. 修改 `src/App.tsx`、`src/data.ts`、`src/tracking.ts`，接入 DTS 问题单映射。
4. 修改 `bridge/service.py`，注册 DT/DTS 路由并处理生命周期。
5. 修改 `vite.config.ts`，把 `/api/dt` 和 `/api/dts` 加入代理。
6. 同步测试文件，确保 DT 前后端链路被自动化测试覆盖。

## 6. 验收标准

同步完成后，至少要满足：

- `npm test` 通过
- `python -m unittest tests.test_dt` 通过
- `npm run build` 通过
- 浏览器访问 `#dt` 时，点击“执行 DT”能触发真实后端调用
- 网络请求出现 `POST /api/dt`，响应为 JSON
- 页面不再出现 `buildSimulatedReport()` 相关调用
- DTS 问题单能通过 `/api/dts/tickets` 拉取并映射为工作台 ISS 任务