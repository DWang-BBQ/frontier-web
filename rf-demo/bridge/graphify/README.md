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
