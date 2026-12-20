# Frontier RF 更新日志

## 2026-12-20 · 远端 DT 门禁、覆盖率接入与同版本自验

- DT 在 Linux 已检出的分支或完整提交上构建并运行 GTest。构建前后核对版本和工作区，检查退出码、用例数与报告完整性。全跳过、异常退出、存在未提交改动等情况不能放行。
- Review 可按完整 SHA「执行同版本 DT」。MR 的 Issue 填写 DTS 单号后由 DTS MCP 维护关联。走单时可预览并追加同项目、同任务、同版本的检视与 DT 摘要，保留原文，仍需人工核对和提交。详见 [DT 使用说明](./rf-demo/README.md#dt-门禁与同版本自验)。
- **覆盖率接入状态**　已预留 Linux 采集接口，支持校验结果、合并门禁报告、保存和展示。当前 [`collect()`](./rf-demo/bridge/dt/coverage.py) 返回 `None`，生产脚本尚未接入。R2、R3 显示「未采集」，不参与放行。下方提供可重复运行的本地模拟验收。

### 生产 Linux 如何接入已有覆盖率脚本

1. **配置工作区**　在 `rf-demo/review.local.json` 合并下面的示例，按实际项目替换三个值。Bridge 所在机器需能用 `ssh -o BatchMode=yes` 免交互登录，远端需有 Git、flock、CMake、make、项目编译环境和覆盖率工具。使用专用检出目录，先确认 `git rev-parse HEAD` 和工作区状态。**每次 DT 会清理并重建 `Test/dt/build`**，不会自动拉取或切换分支。真实地址、密钥和凭证留在部署环境。

   ```json
   {
     "dt": {
       "org/group/repo": {"host": "user@192.0.2.10", "code_root": "/work/remote-repo"}
     }
   }
   ```

2. **确认脚本约定**　用同一 SSH 账号在测试工作区手动跑通，记录工作目录、触发命令及参数、依赖的构建产物或插桩选项、增量对比基线、成功与失败标志、超时时间、报告路径和脱敏样例。若脚本需要基线 SHA，需由脚本或后端明确解析并记录，现有入参只提供被测 SHA。当前 [`DtStore.remote()`](./rf-demo/bridge/dt/service.py) 只读取 `host` 和 `code_root`，仅在 JSON 中新增脚本路径不会生效。
3. **实现采集**　在 [`bridge/dt/coverage.py`](./rf-demo/bridge/dt/coverage.py) 实现 `async collect(*, host, code_root, project, run_id, branch, commit_sha, log)`。脚本路径和工作目录由后端确定，参数逐个用 `shlex.quote` 转义。可在函数内导入 `from .runner import remote_capture`，用 `code, out, err, tail = await remote_capture(host, command, timeout=seconds)` 执行。用 `log("正在计算增量覆盖率")` 更新前端阶段，避免把凭证或原始日志放入阶段和错误信息。
4. **等待并取回本次产物**　同步脚本检查退出码和报告完整性。异步脚本保存任务号，按该任务轮询到成功或超时，再读取对应报告。按运行编号隔离产物，保留实际提交 SHA，禁止取公共目录里最新的一份。DT 的远端 `flock` 在采集前已释放，若依赖共享构建目录，需在构建锁内留存本次产物，或将采集纳入同一次加锁执行。使用共享源码时再次核对版本。远端输出每个流上限 8 MiB，大报告宜在 Linux 端先提取所需字段。
5. **生成门禁数据**　把脚本输出转换为 `CoverageResult(run_id, commit_sha, files, rules)`。运行编号和完整 SHA 应来自可核实的报告或任务记录，不能用请求值覆盖不匹配的产物。脚本失败、超时、缺报告或解析失败应抛出带脱敏原因的异常。仅明确未启用采集时返回 `None`。

下面是转换后的示例，字段对应 [`DtFileCoverage` 和 `DtGateRule`](./rf-demo/src/dt/model.ts)。示例门限用于本地验收，生产值以项目规则为准。

```json
{
  "run_id": "dt-0123456789abcdef0123456789abcdef",
  "commit_sha": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "files": [
    {"file": "src/dpd.c", "lines_hit": 18, "lines_total": 20,
     "branches_hit": 6, "branches_total": 10, "threshold_branch": 75,
     "missing_branches": ["L42: timeout", "L53: reset", "L61: retry", "L68: abort"]}
  ],
  "rules": [
    {"id": "R2", "label": "增量行覆盖率", "actual": "90%", "threshold": "≥ 85%",
     "passed": true, "blocking": true, "note": "18/20 行命中。"},
    {"id": "R3", "label": "增量分支覆盖率", "actual": "60%", "threshold": "≥ 75%",
     "passed": false, "blocking": true, "note": "6/10 条分支命中。"}
  ]
}
```

适配器应校验命中数和总数为非负整数且命中数不大于总数。前端按各文件命中数之和除以总数之和计算百分比，最多显示一位小数。后端按相同口径生成 `actual` 和判定。分母为零时页面目前显示 0%，上线前需确认无增量时的规则。文件行覆盖率红线目前固定为 85%，分支红线来自 `threshold_branch`。若项目行门限不同，需同步调整 [文件明细](./rf-demo/src/dt/DtPage.tsx)。

### 从点击执行到页面显示，逐段核对

在浏览器开发者工具的「网络」面板保留请求记录，筛选 `/api/dt`，按同一个运行编号核对以下各步。

| 环节 | 操作与预期结果 |
| --- | --- |
| 前端发起 | 在「DT 门禁」选项目，输入远端当前分支或 40 位 SHA，点「执行 DT」，也可从 Review 点「执行同版本 DT」。[`useDt.launch`](./rf-demo/src/dt/api.ts) 发送 `POST /api/dt`，请求头含 `X-Frontier: dt` 和 `Content-Type: application/json`，请求体示例为 `{"project":"org/group/repo","branch":"main","task_id":""}`。响应返回 `{"id":"dt-…"}`。没有单独的覆盖率按钮或浏览器直连 Linux 的步骤。 |
| 远端执行 | [`DtStore._execute`](./rf-demo/bridge/dt/service.py) 调用 [`run_remote_dt`](./rf-demo/bridge/dt/runner.py)，经 SSH 构建并运行 `Test/dt/build/deplibs/taihang_test`，取回 GTest JSON。仅当初次门禁为 `PASS` 时，`coverage.attach` 才调用 `collect`。核对 Linux 任务号、运行编号、被测 SHA 和本次原始覆盖率报告。 |
| 合并与保存 | `attach` 校验编号、SHA、非空文件明细以及 R2、R3 各一条，将 `files` 写入 `report.coverage` 并替换两条规则。阻断规则未通过时改为 `BLOCK`。Bridge 将运行记录和报告写入 `rf-demo/.dt/dt.sqlite`。 |
| 进度与结果 | `GET /api/dt` 返回列表。运行中通过 `GET /api/dt/events` 的 SSE 查看 `runs[].stage`，短任务可能直接完成。按 ID 查 `stats.coverage.R2`、`stats.coverage.R3` 百分比字符串及 `stats.verdict`。再看 `GET /api/dt/{id}` 的 `status`、`report.commit_sha`、`report.rules`、`report.coverage` 和 `report.verdict`。 |
| 页面与导出 | 在 `#dt/{id}` 核对顶部分支覆盖率，在「套件与覆盖率」核对「门禁规则清单」和「变更文件增量覆盖率」。阻断时展开 R3，点「查看缺失分支」。刷新后再导出 `dt-summary.json` 和 `DT门禁报告.md`，将 JSON 与详情中的 `report` 对照，核对 Markdown 中的汇总与规则。 |

### 先本地复现，再用真实脚本验收

在 `rf-demo` 目录使用 Python 3.11+ 虚拟环境和项目所需的 Node.js 执行。[`test_dt_coverage.py`](./rf-demo/tests/test_dt_coverage.py) 用模拟 SSH 和采集结果驱动真实 DT 接口、SQLite 与构建后的前端。预览仅开放本机 DT 接口，使用临时数据库，退出即清理，不连接生产主机。

```sh
python -m pip install -r bridge/requirements.txt httpx
npm ci
npm run build
npm test
python -m unittest discover -s tests -p "test_dt*.py"
python -m tests.test_dt_coverage --preview
```

打开 [本地模拟验收页](http://127.0.0.1:18766/#dt)，选 `Demo/Radio`，在「测试分支或提交」逐个输入下表的值并点「执行 DT」。这些分支名仅用于模拟服务。四组数据的 GTest 用例均通过。

| 输入 | 接口预期 | 页面预期 |
| --- | --- | --- |
| `demo/pass` | `completed`、`PASS` | 门禁通过，行 18/20 = 90%，分支 8/10 = 80% |
| `demo/block` | `completed`、`BLOCK` | 暂缓合入，分支 6/10 = 60% 低于 75%，可定位到 `src/dpd.c` 的 `L42: timeout` |
| `demo/none` | `completed`、`PASS`，`coverage: []` | 未采集，两条规则未评估 |
| `demo/stale` | `failed`，`report: null` | 提示运行编号或提交版本不一致，不显示旧报告 |

**真实脚本验收**　停止预览，完成上面的适配和本机配置后，在 `rf-demo` 运行 `python -m bridge.service`，打开 [实际 DT 页面](http://127.0.0.1:8765/#dt)。先在隔离的 Linux 工作区选已知达标和不达标的两个提交，分别检出后按完整 SHA 触发。对照同一基线下的原始产物、接口详情、页面和导出，逐文件核对命中数、总数、缺失分支与最终判定。再用测试脚本模拟超时、错误退出、缺文件和错版产物，均应显示失败原因且无可引用报告。最后让 GTest 失败一次，确认未触发采集。只有以上对照通过，才算完成生产脚本联调。

## 2026-12-19 · FVTool 滤波器设计与分析

- 从「射频算法 → FVTool」进入，也可在对话中输入 `/fvtool` 后点击工具卡片。打开页面时不会自动计算。填写 FIR 或 IIR 低通指标后，点击「设计并分析」查看频响。也可以通过「更多参数」或示例方案进入工作台，调整参数后再计算。
- 支持低通、高通、带通和带阻设计，可固定 FIR 抽头数或 IIR 阶数，也可按指标自动定阶。支持实系数和复系数，可导入已有系数、导出浮点系数 CSV 或完整方案快照 JSON。
- 工作台适配 16:9 屏幕，默认用单图显示幅频响应。主曲线改为蓝色细线，低通全频视图可查看通带纹波局部放大图。可切换双图或四图，用游标读数、固定方案对比，在底部查看实测指标与余量。
- 点击「新建 / 最近」可继续调参或重新打开历史方案。恢复历史方案时复用原有系数。自动生成的方案名随参数更新，手动命名会保留。

**升级提示**　已有本机服务需在 `rf-demo` 目录运行 `python -m pip install -r bridge/requirements.txt` 安装 NumPy 和 SciPy，然后重启服务。单文件版可浏览参数和示例，计算和历史记录需要本机服务。详见 [FVTool 启动说明](./rf-demo/README.md#fvtool-滤波器设计)。

## 2026-12-19 · 工作台入口文案与字体

- 更新智能对话、工作流、SDD、Review、DT 门禁和 Graphify 的入口文案，保留原有操作流程和判定规则。补齐标题圆体与正文中文字形，减少同一行文字混用不同字体的情况。

## 2026-12-18 · Graphify、DT 门禁与个人跟踪

- Graphify 支持从本机项目构建图谱或读取已有结果。可在「模块分组」查看组内调用链，在「函数调用」按调用方向追踪路径，并切换到「文件依赖」查看文件间关系。详见 [Graphify 使用说明](./rf-demo/bridge/graphify/README.md)。
- DT 门禁报告分为「阻断原因」「套件与覆盖率」和「执行日志」，可从阻断项定位失败用例与缺失分支。该版本使用模拟数据，不会实际运行测试或阻止合入。
- 「我的工作」拆分为 Version Plan 与 DTS，分别跟踪个人需求进度和问题处理记录。智能对话与工作流统一了输入框、工具选择和关联 PR 或 DTS 的操作。

## 2026-12-17 · SDD 阅读与跳转修复

- 修复原始需求折叠、目录滚动定位和重复点击同一追踪项时的跳转问题。Vite 预览与开发模式共用本机服务代理配置。

## 2026-12-17 · SDD 原始需求附件

- 原始需求支持多选、拖放和粘贴文件。可单独预览、移除附件，也可以只上传文件启动任务。原有文字描述保留。
- Markdown、TXT 和 CSV 可在浏览器直接读取。连接本机服务后还可以提取 DOCX、XLSX 和文字版 PDF。规格、详设与检视共用带文件名的原始需求。

## 2026-12-17 · SDD 领域需求与设计检视

- 新建任务时可以追加 UTF-8 Markdown 或纯文本，合计支持 64,000 字。可选择自动判断、轻量、标准或完整设计。
- 需求规格保留原文，列出领域需求、可行性和对应的验收标准。详设按需展示模块、数据结构、算法精度和边界，移除寄存器设计字段。
- 每条验收标准都要有对应的修改点，每组修改点与验收标准都要有测试场景和观测点。缺失时会提示具体编号。
- 在「详细设计」中可主动发起只读设计检视，查看依据、跳转到相关条目、按意见修订或下载检视报告。启用后，编码和 DT 需要当前版本通过检视。规格或详设修订后需要重新检视。

## 2026-12-17 · Review 链接、后端回退与报告

- 从 CodeHub 的 MR 概览页或差异页（`/diffs`）复制的链接均可直接发起检视。其他未知子路径仍会被拒绝。
- 检视引擎以所选 Agent 为主后端，并启用 `codeagent,codex` 回退列表。单条意见的 Ask 和 Plan 仍使用发起检视时选定的 Agent。
- 报告显示风险分与后端回退状态。检视意见保留长路径、行号、置信度及复核结果，单侧代码引用自动换行。
- 「完整报告」分列特性检查、UT 建议和已核实的测试引用，可展开查看缺少的特性检查。

## 2026-12-17 · SDD 执行与恢复

### 工作流变更

- 修订需求规格或详细设计后，后续步骤会标记为「需同步」。旧文档仍可查阅，页面会引导你从最早过期的步骤继续。
- 规格判定为 `BLOCK`、缺少验收标准或阻断问题没有默认假设时，需要先补充需求。已确认的默认假设仅对当前规格版本有效。
- 创建开发分支前核对任务启动时的基线提交。重新编码前若检测到额外改动，会要求确认。确认后工作区再次变化时，本次编码会停止。
- 生成 DT 用例前后都检查分支、提交和实际代码差异。用例与验收项的关联须与覆盖矩阵一致，实际测试仍需单独执行。

### 修复

- 避免追问、修订或重复点击相互覆盖结果。同一本地服务内，多个任务无法同时在同一工作区编码或设计 DT。
- 修复刚启动就停止、服务中断后仍显示执行中，以及旧页面的停止请求误取消新一轮执行的问题。
- 生成或保存失败时保留上一成功版本。追问失败会保留输入，修订失败后刷新页面仍可通过「重新编辑修订」找回原文。
- 修正中文路径、隐藏文件和重命名文件的变更范围检查。遇到 Git 读取失败或 Agent 输出不完整时，明确报告失败。

### 使用提示

取消或失败后，本地分支和已写入的代码会保留。请先检查 Git 差异及超出详设范围的文件，再决定是否继续。详见 [SDD 运行与恢复](./rf-demo/bridge/sdd/README.md#运行与恢复)。
