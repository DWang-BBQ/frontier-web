# Frontier Graphify Bridge

本机代码架构知识图谱桥接模块，挂载在 `python -m bridge.service` 的 `/api/graphify` 路径下，复用 `rf-demo/review.local.json` 的 `projects.*.repo_path` 配置。

## 执行策略（优先本地 Graphify，未安装自动静态分析）

1. **已有产物直读（`graphify-existing`）**：自动探测目标仓库下的 `graphify-out/graph.json`（及 `GRAPH_REPORT.md`、`graph.html`），存在且未勾选「强制重建」时直接加载，零重跑开销。
2. **本机 Graphify CLI（`graphify-cli`）**：若本机安装了开源 `graphifyy`（`uv tool install graphifyy`），自动顺序执行 `graphify extract <repo_or_subpath> --code-only --out <run_dir>` 与 `graphify cluster-only <run_dir> --no-label`，零 LLM 费用、零污染目标 Git 工作区，产出真实 Tree-sitter AST `graph.json`、`GRAPH_REPORT.md` 与 `graph.html`。
3. **Agent Skill 协同**：若工程师已在 Codex / Claude Code / Antigravity 中通过 `graphify install --platform codex` 运行 `/graphify .` 生成了含文档与语义边的 `<repo>/graphify-out/`，工作台会自动识别并优先直读。
4. **内置零依赖静态分析回退（`static-ast`）**：本机未安装 `graphify` CLI 且无 `graphify-out/` 时自动回退，解析 C/C++（`#include` + 函数定义/调用）、Python（`ast` 导入/符号/调用）、TS/JS（ES import + 导出符号）及 Markdown 文档引用，生成同结构 `graph.json`、`GRAPH_REPORT.md` 与 `graph.html`。

## 接口概览

- `GET /api/graphify`：本机 CLI 状态、各项目 `graphify-out/` 探测与历史运行列表
- `GET /api/graphify/events`：SSE 实时进度流
- `POST /api/graphify`：启动图谱加载或构建（支持 `subpath` 局部目录、`mode: auto|cli|static|existing`、`force_rebuild`）
- `GET /api/graphify/{id}`：获取归一化图谱（节点坐标、社区、God Nodes、跨社区桥梁、统计与 `GRAPH_REPORT.md`）
- `POST /api/graphify/{id}/query`：零 token 图查询（`bfs` 邻域搜索、`path` 最短路径、`explain` 节点上下游解析）
- `GET /api/graphify/{id}/files/{name}`：下载 `graph.json` / `GRAPH_REPORT.md` / `graph.html`
- `GET /api/graphify/{id}/preview`：在严格 `Content-Security-Policy: sandbox allow-scripts` 隔离源下预览原生 `graph.html`

## 函数调用与文件依赖

- 在「模块分组」中点击函数，可查看调用方、被调函数及源文件位置。每组优先显示一条最多 6 个函数的组内调用链。选择时考虑组内调用、上下游衔接、链长和涉及的文件数。只有引入关系的头文件和被至少 4 个节点调用、没有下游调用的公共依赖单独列出。排序用于导航，无法确定业务重要性。
- 「函数调用」按原始函数 ID 沿有向调用边追踪，保留同文件调用。可在「路径追踪」中选取起点和终点。同名函数可按文件和位置区分。「文件依赖」和「全局图谱」仍使用文件关系，包含引入和引用。120 个节点的画布上限不影响函数图。
- 归一化结果的 `call_graph` 包含函数节点和有向边。查询参数 `level` 可选 `function`、`file` 或默认的 `auto`。用 `function` 和节点 ID 查询可避免同名歧义。旧快照会从保留的原始图谱升级。只有文件关系的旧静态快照需要重新构建。
- 内置静态分析从函数体提取直接调用，优先匹配同文件定义，目标不唯一时跳过。这些边标为推断。复杂 C/C++ 声明、宏展开、函数指针、动态分派和嵌套闭包可能漏报或误报。仅有文件依赖或符号列表时，无法据此还原具体调用。
