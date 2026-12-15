# RF & SW Workbench — 前端工程化与生产接口契约方案

## 1. 目标与边界

本阶段以**「先把专业、好用的单人版前端工作台做扎实，同时定死面向生产环境的标准接口契约」**为核心目标：

- **部署形态对齐**：Windows 浏览器访问前端 ↔ Linux 开发机承载后端服务、代码仓、`codex` / `deepseek-harness (dsh)` 与生产 Python 脚本。
- **解耦原则**：生产环境已有 FIR 系数生成、PA 波形解析（CSV/MAT/IQ）、DT 单测、单板验证等 Python 脚本，本阶段通过**标准 Adapter 接口层 + 高仿真 Mock 引擎**实现全功能可交互运行；迁入生产环境时只需对接标准 HTTP/SSE 接口与脚本配置，**前端零重写**。
- **未来 Cowork 预留**：所有任务、运行记录与产物契约默认携带 `owner` / `triggeredBy` 与环境配置项，后续升级多人协作与单板排队时无需破坏数据结构。

---

## 2. 总体分层与接口拓扑

```mermaid
flowchart LR
    subgraph WIN["Windows 本机 (浏览器)"]
        UI["RF & SW Workbench (React + TS + Tailwind + ECharts)"]
        ADAPTER["WorkbenchAdapter 接口层 (Mock 模式 / HTTP+SSE 模式一键切换)"]
        UI --> ADAPTER
    end

    subgraph LINUX["Linux 开发机 (生产环境预留对接面)"]
        API["Control Plane API (FastAPI + SQLite + SSE)"]
        MCP["workbench-mcp & wb-cli (统一进度/产物上报口)"]
        GRAPH["graphify-out (graph.json / graph.html / GRAPH_REPORT.md)"]
        RUNNER["Agent Runner (codex / deepseek-harness / python)"]
        SCRIPTS["生产已有 Python 脚本 (FIR仿真 / PA解析 / DT门禁 / 单板验证)"]

        API --> RUNNER
        API --> SCRIPTS
        API --> GRAPH
        RUNNER --> MCP
        MCP --> API
        RUNNER --> GRAPH
        RUNNER --> SCRIPTS
    end

    ADAPTER <-->|"REST API + SSE 实时进度流"| API
```

---

## 3. 前端信息架构升级（从 Demo 升级为 7 大模块 + 全局监控）

将当前 3000 行单文件 [rf_sw_workbench.tsx](file:///E:/front-web/frontier-web/rf-demo/src/rf_sw_workbench.tsx) 拆分为清晰的模块化前端架构，补齐你提到的全部 6 大研发场景 + `graphify` 看代码 + Subagent 实时进度监控：

| 导航模块 | 对应业务需求 | 核心功能与体验升级 |
| :--- | :--- | :--- |
| **1. 工作流概览** | SDD 全流程 + 端到端串联 | 5 阶段卡片（PA 采集建模 → DPD/CFR 仿真 → 嵌入式开发 → Review/DT 门禁 → 单板验证），展示每阶段活跃任务数、挂载的 Skill/MCP、自检 Checklist 与当前运行中的任务状态 |
| **2. 需求与问题单** | 需求跟踪 & 问题单汇总、SDD 审批、Code Review & DT | 列表 / 4 列看板视图；右侧详情抽屉增强：**SDD 阶段流转条**、**Runner 选择器（`codex` / `dsh` / `python`）**、一键运行 Skill 并推送至实时监控、**Code Review 行级证据 + DT 用例通过率卡片**、**人工审批卡点（Approve / Reject）**、时间线与关联产物（Spec / FIR 系数 / PA 波形 / 图谱节点） |
| **3. DPD/CFR 仿真工坊** *(新增)* | DPD/CFR 仿真、生成 FIR 滤波器系数 | 左侧参数配置面板（采样率、主信道带宽、通带/阻带指标、阶数 `N`、窗函数/算法、定点位宽 `Q1.15` 等）+ 触发按钮（直接脚本或由 `codex`/`dsh` 自动迭代调参）；右侧用 **ECharts** 渲染幅度频响 / 相位响应 / 冲激响应与量化误差，支持系数表预览、导出 `.h` / `.coe` / `.json`，并一键挂回指定 `REQ/ISS` |
| **4. PA 曲线与异常定位** *(重度升级)* | PA 曲线分析、射频 DPD 异常定位 | 将图表从 Recharts **全面切换为 ECharts（Canvas）**，原生支持大数据量流畅缩放（DataZoom）、十字游标精确读数、高清 PNG 导出；支持 **频谱 ACLR / AM-AM / AM-PM / 瞬态漂移** 切换、多曲线叠加对比、CSV 导入，以及一键发起 `pa-diagnose` Agent 异常定位（结合复盘库给出根因假设并支持一键生成 `ISS` 问题单） |
| **5. 代码图谱 (Graphify)** *(新增)* | `graphify` 方便看代码、查调用链与影响面 | 支持切换仓库（`rf_dpd_core`、`dpd_sim` 等）与一键触发 `Re-graph`；主画布支持**交互式代码知识图谱**（基于 `graph.json` 渲染，支持搜索节点、按模块社区着色、点击高亮上游 `Callers` 与下游 `Callees` 影响面，生产模式亦支持无缝切换内嵌 `graph.html`）；右侧展示 `GRAPH_REPORT.md` 摘要（God Nodes / 跨模块依赖）与「在 VS Code Remote-SSH 打开该文件」快捷入口 |
| **6. 资料与复盘库** | 算法公式、历史复盘、嵌入式规范 | 保留并增强检索、公式与代码块复制、与 PA 异常 Case 和 `ISS` 问题单的双向跳转 |
| **7. Skills 与接口配置** | Agent Skills / MCP 管理 + 生产脚本对接状态 | 统一管理 Skills 启停与规则、默认 Agent Runner 偏好（`codex` / `dsh`）、开发机 SSH 地址；新增 **「生产接口契约与连通性面板」**，清晰列出 FIR / PA / DT / 单板 / Graphify 5 个外部接口当前的挂载模式（`Mock` vs `Linux 生产接口`）及输入输出 Schema 预览 |

### 全局新增组件：实时运行监控中心（Agent / Subagent 进度上报）
- **顶栏实时胶囊**：随时显示「运行中 `N` · 待确认 `M`」，点击拉出右侧/底部监控面板。
- **结构化进度视图**：展示每个 `run_id` 的执行器标签（`codex` / `dsh` / `python`）、阶段步骤进度条、Subagent 子任务树、流式日志输出，以及遇到 SDD 详设确认或发版门禁时的 **人工审批按钮（Approve / 打回重跑）**。
- **闭环演示能力**：在当前 Mock 模式下，点任意按钮（如“跑 FIR 仿真”、“跑 Code Review & DT”、“跑 PA 异常定位”、“触发单板验证”、“重建代码图谱”）都会真实模拟 Subagent 分步上报进度、实时日志、产物回填任务抽屉与 PA/图谱刷新，并支持 LocalStorage 持久化（附「重置演示数据」）。

---

## 4. 目录结构改造计划

将 [rf-demo/src](file:///E:/front-web/frontier-web/rf-demo/src) 拆分为清晰的工程目录：

```text
rf-demo/src/
├── main.tsx                    # 入口挂载
├── index.css                   # Tailwind v4 + 轻量滚动条/排版样式
├── App.tsx                     # 顶层布局、全局状态与模态/抽屉协调
├── types/
│   └── workbench.ts            # 全部领域模型 + 后端/MCP/生产脚本契约类型
├── services/
│   ├── adapter.ts              # WorkbenchAdapter 抽象接口 (前端唯一数据入口)
│   ├── mockAdapter.ts          # 高仿真单人 Mock 实现 (含进度流模拟 + LocalStorage)
│   ├── httpAdapter.ts          # 生产 HTTP + SSE 客户端骨架 (接 Linux FastAPI 即生效)
│   └── mockData.ts             # 射频物理波形、FIR 频响、Graphify 图谱、任务与文档种子数据
├── components/
│   ├── EChartBox.tsx           # 通用自适应 ECharts 容器 (支持 Resize 与 PNG 导出)
│   ├── RunMonitorDrawer.tsx    # 全局 Agent/Subagent 实时进度与审批监控面板
│   └── StatusBadge.tsx         # 状态圆点、Runner 徽章等通用基础件
└── features/
    ├── workflow/               # 工作流概览模块
    ├── tasks/                  # 需求与问题单模块 + 任务详情调度抽屉 + 新建弹窗
    ├── sim/                    # DPD/CFR 仿真与 FIR 系数工坊
    ├── pa/                     # ECharts PA 曲线分析与异常定位台
    ├── graphify/               # Graphify 代码图谱浏览器 + 影响面分析
    ├── docs/                   # 资料与复盘库
    └── skills/                 # Skills/MCP 管理 + 生产接口映射配置页
```

---

## 5. 为生产环境预留的标准接口契约（设计在 `types/workbench.ts` 与 `httpAdapter.ts`）

### A. 前端 ↔ Linux 控制面（HTTP + SSE）
| 能力域 | 接口约定 | 说明 |
| :--- | :--- | :--- |
| 任务与问题单 | `GET/POST/PATCH /api/tasks`、`POST /api/tasks/{id}/timeline` | 承接需求跟踪、状态流转与时间线 |
| Agent 运行与上报 | `POST /api/runs`、`GET /api/runs/{id}/stream` (SSE)、`POST /api/runs/{id}/decision` | 触发 `codex`/`dsh`/`python`、推实时步骤日志、提交 Approve/Reject |
| FIR 仿真接口 | `POST /api/sim/fir` | 入参：采样率/带宽/阶数/位宽；回参：频响曲线 + 定点系数（`.h`/`.coe`/`.json`）+ 误差指标 |
| PA 数据解析接口 | `POST /api/pa/parse`、`GET /api/pa/datasets` | 后端兼容解析 CSV / MAT / 二进制 IQ，前端只消费标准 JSON 波形与 KPI |
| Review & DT 门禁 | `POST /api/gates/run` | 触发指定 repo/branch 的静态检查、DT 用例与 Agent Review，返回行级证据片段与通过率 |
| 单板验证接口 | `POST /api/board/verify` | 下发固件/FIR 系数并采集实测数据，回填新 PA Dataset，失败可选自动建 `ISS` 单 |
| Graphify 代码图谱 | `GET /api/graphs/{repoId}`、`POST /api/graphs/{repoId}/rebuild` | 读取 `graph.json` / `GRAPH_REPORT.md` / `graph.html` 地址并支持触发重建 |

### B. Agent（`codex` / `dsh`）上报契约（`workbench-mcp` & `wb-cli` 统一规范）
无论你习惯用 `codex` 还是 `deepseek-harness`，统一只约定 5 个标准调用（同时留好对应的文档说明在工作台内可查看/复制）：
1. `get_task_context(task_id)` — 获取需求规格、指标目标、关联仓库与数据路径
2. `report_progress(run_id, step, percent, log)` — 上报当前子步骤与进度
3. `attach_artifact(task_id, run_id, kind, path, payload)` — 回填 FIR 系数、PA 波形、Review 证据、DT 报告
4. `request_approval(run_id, title, summary, artifact_id)` — 挂起等待工作台人工确认
5. `update_task_or_create_issue(...)` — 更新任务状态或自动提问题单

---

## 6. 分步实现与验证计划（确认后执行）

1. **搭建领域类型与双模式 Adapter 层**（`types/workbench.ts`、`adapter.ts`、`mockAdapter.ts`、`httpAdapter.ts`）+ 通用 `EChartBox` 组件。
2. **拆分并升级原有 5 大模块**（工作流、需求/问题单与 SDD 审批抽屉、PA ECharts 分析台、资料库、Skills & 接口配置页），移除冗余的 `recharts` 依赖，全站图表统一 ECharts。
3. **新增 3 大核心能力模块**：
   - **DPD/CFR FIR 仿真工坊**（交互式参数配置 + 频响/冲激响应 ECharts 图 + 系数导出与任务关联）
   - **Graphify 代码图谱页**（交互式代码依赖图 + 上下游调用链高亮 + `GRAPH_REPORT.md` 摘要 + 任务抽屉联动跳转）
   - **全局实时运行监控面板**（支持选 `codex`/`dsh` 发起任务、看实时分步进度与日志、体验 SDD 人工审批通过/打回、自动回填产物）
4. **验证**：执行 `npm run build`（`tsc -b && vite build`）、`npm run lint`（`oxlint`），并在浏览器实测全部 7 个模块、ECharts 缩放/导出、Graphify 图谱节点点击、FIR 仿真、模拟 Agent 进度上报与人工审批闭环。
