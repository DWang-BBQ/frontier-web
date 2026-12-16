# SDD 需求到设计 · 本地 Codex 桥接脚本

本目录集中存放 **Frontier RF · SDD 4 步规格驱动开发** 的全部后端 Python 脚本（由 [bridge/service.py](../service.py) 统一挂载至 `/api/sdd/*`）。

## 目录结构

| 文件 | 职责 |
| --- | --- |
| [schema.py](./schema.py) | 4 步严格 JSON Schema（`sdd.v1`）、数据归一化、确定性 Markdown 渲染器（`需求规格.md` / `详细设计.md` / `变更摘要.md` / `DT用例.md`）与 Codex 角色 Prompt（含内部自检清单、问题空间/解空间边界、共享状态生命周期与防死锁契约 `state_contracts`）。 |
| [runner.py](./runner.py) | 仓库 `docs/feature/` 特性知识库索引、Git 基线与分支创建（默认主仓干净校验 + `git checkout -b` 不自动 commit，可选 `git worktree` 隔离）、真实 `changes.diff` 与 `scope_guard` 越界核验、以及 `codex exec --output-schema --json` 流式执行与进程树清理。 |
| [service.py](./service.py) | SQLite 状态持久化（`.sdd/`）、SSE 进度流（`/api/sdd/events`）、阻断性 `Open Questions` 软门禁、单步 `Ask`（追问）与 `Revise`（修订并自动标示下游 `stale`）及白名单产物下载。 |

## 验证命令

在 `rf-demo` 目录下运行离线集成测试（临时真实 Git 仓库 + 模拟 Codex CLI）：

```sh
python -m unittest discover -s tests -p test_sdd.py -v
```
