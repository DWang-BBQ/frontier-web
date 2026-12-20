# Frontier RF 前后端分工

**DTS 修改和走单由前端主导，同版本自验由 Bridge 判定，远端单据和 MR 关联由 DTS MCP 维护。** 工程师决定何时执行、采用哪些材料、是否保存或提交。接单 → 分析 → 修改 → DT → Review → 走单是常用顺序，Review 和 DT 也可以独立执行。

## 新需求放在哪里

| 需求会改变什么 | 由谁负责 | 代码入口 |
| --- | --- | --- |
| 用户看什么、怎么填、何时确认 | 前端负责编辑、联动、即时提示、预览、撤销和导航。保留未保存输入 | [页面入口](./src/App.tsx)、各模块组件和表单逻辑 |
| 本机一次执行是否有效、两份报告能否一起使用 | Bridge 读取原始记录，校验项目、版本、状态和证据，返回结论与可展示数据 | [运行服务](./bridge/service.py)、[同版本判定](./bridge/evidence.py) |
| 外部系统实际改了什么 | 前端提交用户确认的动作。Bridge 负责接入、并发保护和传递回执。实际变更以外部系统记录为准 | [DTS 适配](./bridge/dts/service.py)、[Review 执行](./bridge/runner.py)、[DT 执行](./bridge/dt/runner.py) |
| 个人置顶、优先级、备注、筛选与离线演示 | 前端在浏览器保存。刷新远端数据时保留个人部分，离线结果不参与正式判定 | [个人跟踪](./src/tracking.ts)、[DTS 合并](./src/dts/api.ts)、[模拟运行](./src/runs.ts) |

例如，修改自验摘要的措辞只改前端。修改“哪些 DT 可以引用”只改 Bridge。修改 MR 自动关联规则由 DTS MCP 处理。三个需求各有一个负责人。

## DTS 修改与走单

| 动作 | 前端负责 | Bridge 与外部系统负责 |
| --- | --- | --- |
| 打开问题单 | 列表、详情、历史对照、选择动作、渲染动态表单 | Bridge 读取并整理 MCP 返回的单据、节点、事件、字段和远端草稿 |
| 修改 | 合并草稿并提示冲突，控制字段显隐、必填与联动，编辑原因、修改清单、实现说明、测试报告，保留 `false` 和 `null` | DTS 提供节点配置和候选值。Bridge 代理查询和已授权附件读取 |
| 模板 | [前端](./src/dts/presets.ts)按节点管理本地模板，用户选择后只补可编辑的空白正文。模板库和人工核对状态留在浏览器 | 保留 `getTicket.currentNodeData.initialValues`。尚未验证质量部模板库的查询协议，未新增远端调用 |
| 引用自验 | 展示可选记录，排版和转义。用户点追加后重查，若记录变化则保留原文。成功追加后重置测试报告人工核对状态 | Bridge 只读查询本机报告，返回结构化事实。查询不访问 MCP，不修改草稿 |
| 保存草稿 | 用户点保存，前端序列化字段。保存失败保留输入。离线示例只写浏览器 | 在线通过 `POST …/draft` 调用 `saveExcuteDraft`，检查临时文件引用，保存不推进节点 |
| 正式走单 | 前端检查举证、展示目标节点和内容，用户最终确认后发出一次 `POST …/execute`。结果不明时先核对单据，避免重复提交 | Bridge 串行保护同一单据，重读流程状态、比对预期节点、拒绝临时文件引用，再调用 `executeTicket`。DTS 决定是否接受并更新节点 |

这里的 `…` 为 `/api/dts/tickets/{dts_no}`。页面逻辑见 [走单工作区](./src/dts/DtsTransitionWorkspace.tsx)、[字段联动与序列化](./src/dts/engine.ts)、[举证检查](./src/dts/templates.ts) 和 [引用组件](./src/dts/DtsReferences.tsx)。

**引用摘要和走单举证分别判断。** 在 DTS009 有修改且提交审核时，页面要求测试报告正文，以及已上传的截图或关联的测试文档。自验摘要可选，不能替代举证。没有可引用记录时仍可手工填写。MR 的 Issue 填写 DTS 单号后由 DTS MCP 维护关联，工作台不从修改清单反推关联。

## 同版本自验接口

以下接口由 [Bridge](./bridge/evidence.py) 提供。两个页面共用同一份 DT 核验逻辑。Bridge 启动时为本机 Review 和 DT 的 SQLite 历史记录建立查询索引，不改写历史报告。浏览器只用最近 20 条 DT 快照展示列表，点击历史链接时按运行 ID 读取详情。

| 操作 | 输入 | 返回与处理 |
| --- | --- | --- |
| `GET /api/dt/by-review/{uid}` | Review 运行 ID | `eligible` 表示检视版本可用于比对和发起测试。无对应报告时 `match=null`，有报告时返回 `id`、`verified`、`stats`。项目配置和占用状态仍由 DT 服务提供 |
| `POST /api/dt/by-review/{uid}` | Review 运行 ID，JSON 空对象 `{}`，请求头 `X-Frontier: dt` | 重新读取检视记录，取出项目、任务和完整 SHA，交给原 DT 执行器，返回 DT 运行 `id`。普通手动执行仍使用 `POST /api/dt` |
| `GET /api/dts/tickets/{dts_no}/references` | DTS 单号 | `references` 数组仅含可引用项，每项含 `review_id`、`dt_id`、`project`、`iid`、`head`、`passed`、`skipped`、`coverage`。无可用项时返回空数组 |

1. **确定检视版本。** Review 必须属于当前 CodeHub 站点、已完成、明确未过期且有完整 40 位提交 SHA。查看指定 Review 可执行同版本测试，即使检视意见尚待处理。DTS 按单号筛选，再按项目和 MR 分组，每组只看最新检视，建议通过才可引用。未关联任务的 Review 可匹配未关联任务的 DT，二者都不能作为某张 DTS 的引用。
2. **先找最近一次，再判断结果。** [DT 存储](./bridge/dt/service.py) 在全部历史中按项目和任务查最近启动的记录，随后比对报告 ID、项目、任务和完整 SHA。新一次正在执行、失败、取消或版本不符，均不回退到旧成功记录。其他任务的执行不影响查询。新 DT 记录还核对 CodeHub 站点，缺少站点字段的旧记录沿用原匹配范围。
3. **区分执行结束和通过。** `completed` 只表示执行结束。核验通过还要求 `PASS`、退出码为 0、工作区干净、实际通过至少一条、零失败、计数一致。阻断或未核验的同版本报告可在 Review 查看，不能作为 DTS 引用。覆盖率未采集时显示“未采集”，接入 Linux 脚本后由 [覆盖率适配器](./bridge/dt/coverage.py) 核验运行 ID、SHA 和项目规则。
4. **区分本机快照和远端现状。** 重查引用只核对本机记录。MR 有新提交时，需在 Review 点击“检查新版本”。已追加的文字归用户编辑，后续运行不会自动改写。查不到检视返回 404，版本失效或工作区忙时启动返回 409，前端提示核对，不自动重试执行。

## 其他模块

| 模块 | 前端 | Bridge 与执行端 |
| --- | --- | --- |
| Version Plan | PR 原文只读，个人进度、交付项、提醒和转入 SDD 由页面管理 | 本仓库尚无 PR MCP 路由。后续独立接入需求系统，个人进度不回写 PR |
| [SDD](./bridge/sdd/README.md) | 需求录入、附件预览、深度选择、追问、确认与产物阅读 | Bridge 控制步骤依赖、版本、Git 工作区和产物，Codex 执行修订。生成 DT 用例与执行 DT 分开记录 |
| [Review](./src/review/ReviewPage.tsx) | 选择 MR 和 Agent、阅读报告、提问、标注采纳或误报 | Bridge 获取 CodeHub 元数据，运行引擎，核对报告版本并保存讨论。人工标注不改原报告，不自动合入 |
| [DT](./src/dt/DtPage.tsx) | 选择项目和版本、启动或停止、查看规则与用例、下载报告。浏览器缓存供阅读 | Bridge 控制互斥与执行状态，Linux 构建和运行测试，Bridge 解析 GTest 并给出门禁结论 |
| [Graphify](./bridge/graphify/README.md) | 图谱布局、缩放、筛选、选择起点和终点 | Bridge 加载或生成图谱，区分文件依赖与函数调用，执行图查询，标示推断来源 |
| [FVTool](./bridge/fvtool/service.py) | 参数与单位输入、图表交互、历史方案选择 | Python 校验参数，设计、分析、测量、判定并持久化方案 |
| Chat、Workflow、PA、CP、BBIT | 当前本地规则、导入或演示流程。标明数据来源 | 尚无对应生产执行链路。接入后由 Bridge 管理运行与实测产物，演示数据继续隔离 |

## 变更与验收

- **新增字段或交互**先改所属页面和模块的 `api.ts`、类型及组件。跨页面只传必要的 ID 和动作，避免在 [App.tsx](./src/App.tsx) 复制业务规则。
- **新增执行或判定**在所属 Bridge 模块实现。跨模块判定通过存储接口读记录，页面消费结果。凭证、SSH、仓库路径和生产脚本由执行端管理。
- **后续拆分顺序**先把走单工作区的字段控件和草稿状态逐步提取到 `src/dts/`，保持前端负责流程。再分离 DT 真实报告展示和样例计算。新增生产工具时沿用各自的模块接口。
- **回归验证**在 `rf-demo` 运行 `npm test`、`npm run lint`、`npm run build` 和 `python -m unittest discover -s tests`。重点用例见 [同版本接口](./tests/test_dt_evidence.py)、[前端请求与排版](./tests/dt-frontend-backend.test.mjs) 和 [DTS 表单](./tests/dts-p0-p2.test.mjs)。
