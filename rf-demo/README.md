# Frontier RF · 射频研发工作台

开发前请参阅[前后端分工与接口](./ARCHITECTURE.md)。DTS 修改和走单由前端主导，Bridge 统一核验 Review 与 DT 的同版本结果，DTS MCP 维护 MR 关联。

单文件版可离线体验。SDD 开发、Review、DT、DTS、Graphify 和 FVTool 共用本地服务。全局 Linux 调试选项只改变模拟运行的环境标签。PA 示例曲线和 KPI 分别构造，仅用于验证工作流。请用非敏感样例试用 PA 的 CSV 导入，文件数据会保存到浏览器本地存储中。

- 直接打开 [dist/Frontier-RF.html](./dist/Frontier-RF.html) 体验单文件版。该文件由构建生成，可以单独复制。不同浏览器、地址与离线文件的记录各自独立。
- 打开或刷新首页时，Frontier 标志会短暂出现。点击、按键或滚动均可跳过。直接进入其他页面、站内返回首页或启用系统的“减少动态效果”时，会跳过片头。
- 研发环境使用 Node.js 24。首次安装依赖运行 `npm ci`，然后 `npm run dev`。用 `npm test`、`npm run lint` 和 `npm run build` 验证与打包。
- [DTS 更新说明](./CHANGELOG_DTS.md)包含级联选择与走单校验的变化。[开发和验证环境](./DEPENDENCIES.md)介绍可选 SSO 登录及 `npm run test:all` 完整离线回归。
- 首页进入 Chat 或 Workflow，也可从左侧直达各工具。用 `Ctrl+K` 搜索工具、PR、DTS、运行、Skill 和资料，按 `Esc` 关闭详情。试用建议见[设计说明](../implementation_plan_v2.md)。
- 在智能对话或工作流里，输入 `/` 选择工具，点 `+` 关联 PR 或 DTS。按 `Enter` 发送或生成计划，按 `Shift+Enter` 换行。智能对话使用本地规则，试试“对 ISS-048 做 Review”，再发“再做 DT”，点“转到工作流”查看关联该 DTS 的计划。对话在页面内切换时保留，刷新后清空。麦克风与声波按钮只演示示例文字，不采集音频。
- 代码开发的 Review 和 DT 门禁可分别执行。Graphify 展示内置示例模块，BBIT 日志来自模拟射频 UT。CP 分析用虚拟扫功率数据演示 LMBA 两路输入的幅相关系。所有示例均未连接实际仓库、板卡或供方数据源。

## FVTool 滤波器设计

在 `rf-demo` 目录安装前端依赖并构建（`npm ci`、`npm run build`），然后在 Python 虚拟环境中运行 `python -m pip install -r bridge/requirements.txt` 和 `python -m bridge.service`。打开[本机 FVTool](http://127.0.0.1:8765/#fvtool) 即可开始。滤波器计算使用 NumPy 和 SciPy，无需配置 Review 或登录 Agent。单文件版可浏览参数和示例，计算与历史记录需要连接本机服务。

- 入口可直接设置 FIR 或 IIR 低通指标。点击「设计并分析」才会计算。「更多参数」和示例方案会先打开编辑区，支持高通、带通和带阻等响应类型。
- 工作台左侧调整参数，右侧可切换单图、双图或四图，底部查看实测指标与系数。通过「新建 / 最近」返回入口，可继续调参或打开历史方案。历史记录保存在本机 `.fvtool/` 目录。

## 我的工作

- **Version Plan**（`#version-plan`）跟踪个人系统需求。原始需求只读，点击阶段线可调整个人进度。详情内可记录进展、核对交付项，也可把 PR 编号、标题和原始描述带到 SDD 页面。旧地址 `#tasks` 会打开 Version Plan。
- **DTS**（`#dts`）跟踪问题。连接 DTS MCP 后可查询待办、查看详情和进入走单。在线保存草稿和确认走单会写入远端。离线示例只保存在当前浏览器。
  - **走单模板**　在「管理模板」里分栏粘贴质量部的空白模板，或导入 [JSON 示例](./examples/dts-template.json) 后编辑并保存。在「选择模板」中选一次，即可同时预填「开发处理」和「测试与澄清」的空项。已有正文、处理人、判断项和附件保持原样。
  - 模板按浏览器站点和流程节点保存。换机器或站点可导出 JSON 后重新导入。内置提纲和示例只供试用，未连接质量部模板库。每个 JSON 文件包含一套模板，最大 512 KB。导入前请移除原单结论、人员及 MR。
  - 确认页默认显示中文选项路径，可切换到「查看提交 JSON」核对原始编码。草稿保留待填提纲，正式走单跳过未填写的可选提纲。测试文档标记保存在当前浏览器，同一单据、节点和处理人恢复草稿时按附件匹配。换设备或清空站点数据后请重新核对标记。
- 列表中按 `/` 搜索当前视图，按 `J`、`K` 选择，按 `Enter` 打开详情。点击信号格设置个人优先级，星标关注，图钉置顶。提醒在页面内显示。导出当前筛选结果会包含进展、下一步和等待事项，排除私人备注、草稿和定位笔记。
- 新建本地事项仅在当前浏览器保存，Agent 栏的即时答复使用本地规则。详情的「关联」页可查看已关联的本机运行与报告。

## DT 门禁与同版本自验

按[启动本地服务](#启动本地服务)的说明构建前端并启动 Bridge。单独使用 DT 时不需要 Agent。参照 [review.example.json](./review.example.json) 的 `dt` 配置，为每个项目填写 SSH 主机 `user@host` 和 Linux 仓库绝对路径 `code_root`。本机需要能免交互登录，远端需要 Git、flock、CMake、make 及项目的编译环境。

1. 在「DT 门禁」选择项目，可选关联单号。输入远端已检出的分支或完整 40 位 SHA。执行时会清理并重建 `Test/dt/build`，运行 `deplibs/taihang_test`。工作台不会拉取、切换分支或提交代码。同一远端工作区只允许一个构建。
2. 构建前和回归后检查分支、提交与工作区。存在未提交改动时仍展示用例结果，仅供自测。没有实际执行的用例、报告不完整、异常退出或版本变化均无法放行。按分支重跑会测试该分支当前检出的提交，原项目不可用时禁止重跑。
3. 在 Review 报告点击「执行同版本 DT」时，页面只传检视编号，由 Bridge 读取该次检视的项目、任务和完整 SHA 发起测试。若已先跑 DT，Bridge 在全部本机历史中查询该项目和任务最近一次执行，再核对版本。未核验退出码的历史报告不能用于引用。
4. MR 的 Issue 填写 DTS 单号后，由 DTS MCP 维护关联。若 CodeHub CLI 返回的 `issue` 是单个 DTS 单号，未手选任务的 Review 会用它归档。走单时无需为引用摘要再填写 MR 链接。最新检视建议通过、未标记过期且同版本 DT 通过时，可在测试报告中预览和追加摘要。摘要来自本机快照，请核对 MR 最新版本。追加保留原文并重置人工核对状态，不会自动保存、提交或替代测试举证。

[覆盖率接口](./bridge/dt/coverage.py)暂不调用生产脚本。未采集时不参与放行判定。接入后需返回本次运行编号、提交 SHA、文件明细和两条覆盖率规则。编号或版本不一致的结果不予采纳。

## SDD 规格驱动开发（Codex）

在左侧「代码开发 → SDD 开发 → 查看示例」可离线体验完整 4 步流程（`需求规格.md` → `详细设计.md` → `变更摘要.md` → `DT用例.md`），含共享状态生命周期与防死锁契约、软门禁待澄清问题及 Codex 追问/修订闭环。所有文档与代码修订均由 Agent 执行，前端保持只读。

在[开发预览页](http://localhost:5173/#sdd)使用「开始拆解」时，需要同时运行前端和本机服务。先在 `rf-demo/review.local.json` 中配置 `projects`，将每个项目的 `repo_path` 设为有提交记录的 Git 仓库根目录。确认 Git 可用、Codex CLI 已登录并安装了 `bridge/requirements.txt` 中的依赖。然后在 `rf-demo` 下分别运行 `python -m bridge.service` 和 `npm run dev`。开发预览会将本机的 `/api/sdd` 请求转发至 `127.0.0.1:8765`。如果页面已打开，启动服务后点「重新连接」即可保留已选附件。

新建任务时可以手写描述，也可以直接上传需求文件。点击「上传文件」、拖入输入框或粘贴文件，点击文件名即可核对正文。支持一次选多份，最多 8 个文件，单文件不超过 8 MB。描述、附件名称、分隔符和提取正文合计不超过 64,000 字。多版材料建议在描述中注明以哪份为准。

- 浏览器可直接读取 Markdown、TXT 和 CSV，支持 UTF-8 或带 BOM 的 UTF-16。离线单文件版可以预览和移除这些附件。
- 连接本机服务后还支持 DOCX 正文和表格、XLSX 可见工作表和文字版 PDF。已有环境需要更新 `bridge/requirements.txt` 中的依赖并重启服务。图片、图表、复杂版式和扫描件需要另行转成文字。
- Office 和 PDF 在选择时发给本机服务，原文件仅在内存中解析。点击「开始拆解」会把名称和提取的文字随描述保存到本机任务，作为原始需求传给配置的 Codex。请确认材料适合该模型处理。

系统默认按复杂度选择设计深度，也可以手选轻量、标准或完整。涉及数值算法时，详设包含公式、单位、精度、取整和边界条件。

离线示例中打开「详细设计 → 开始检视」，点击 AC-002 或 CP-001 查看超时恢复要求与修改点。通过「按意见修订」发送预填的测试建议，再点「重新检视」。更新代码并重新生成 DT 后可以看到超时重试用例。离线交互使用预设场景，不会调用本机 Codex 或执行测试。

- 后端脚本独立整理在 [bridge/sdd](./bridge/sdd/README.md)（`schema.py` / `runner.py` / `service.py`），复用同一本地服务（`python -m bridge.service`）与 `review.local.json` 的 `projects` 配置（仅需 `repo_path`，可选 `base_branch` 与 `feature_dir`，默认自动探测仓库内 `docs/feature` 特性知识库）。
- Step 1 / 2 / 4 使用 `codex exec --sandbox read-only` 产出受 Schema 约束的结构化 `sdd.json` 并确定性渲染对应 Markdown；Step 3 默认在主仓库校验工作区干净后 `git checkout -b`（不自动 commit，也支持可选 `worktree` 模式），再执行 `codex exec --sandbox workspace-write` 并由后端直出真实 `changes.diff` 与 Scope Guard 范围核验。
- 数据保存在本机 `.sdd/` 目录。版本校验与失败恢复规则见[更新日志](../CHANGELOG.md)和[运行与恢复](./bridge/sdd/README.md#运行与恢复)。
- 离线测试可运行 `npm test` 与 `python -m unittest discover -s tests -p "test_sdd*.py"`。

## Review 只读检视

在左侧「代码开发 → Review → 查看示例」体验检视意见和行为变化。示例只用预设文本，按意见分别保存本机讨论与处理状态。当前 MR 的行为对比来自检视报告，Plan 给出的修复后行为是预测。两者都不能替代实测。

### 启动本地服务

在执行机器上安装 Python 3.11+、Git、已登录的 codehub-cli 和至少一种已登录的 Agent CLI（codeagent 或 codex）。将 feature-based-review 及其 Python 环境安装在同一台机器。服务继承启动终端的 PATH 和 CLI 登录环境。先确认 codehub-cli 的当前站点与下方配置一致。DeepSeekHarness 暂未接入。

1. 在 rf-demo 下将 [review.example.json](./review.example.json) 复制为 `review.local.json`。将 host 改为 CodeHub 域名，projects 下的键填写完整项目路径。对应配置的 repo_path 指本机代码仓库根目录，review_root 指含 review.py 的检视引擎目录，python 指引擎的解释器，均为绝对路径。Windows 可用 `E:/work/repo` 形式。桥接服务的解释器可独立安装。此文件不存凭证。
2. 在 rf-demo 目录运行以下命令，建议为服务创建并激活独立虚拟环境。

```sh
npm ci
npm run build
python -m pip install -r bridge/requirements.txt
python -m bridge.service
```

3. 打开 [Review 工作台](http://127.0.0.1:8765/#review)，粘贴 MR 概览页或差异页（`/diffs`）的完整链接，选择已配置的 Agent，点击「开始检视」。修改本机配置后重启服务。Linux 调试可在 Linux 上启动同一服务，从本机执行 `ssh -L 8765:127.0.0.1:8765 user@host` 并打开同一地址。仅在可信的单用户环境使用，服务绑定回环地址，不提供多用户身份认证。不要直接暴露到局域网。

### 运行与讨论

- 仅手动检视。浏览器提交 MR 链接、Agent 和可选的 PR 或 DTS 编号，本机服务按配置查找仓库和引擎。运行中心单独列出 MR 检视，离开页面不停止运行。检视期间用 SSE 更新阶段记录，完整日志保存在运行目录。
- 同一站点、项目、MR、基线、提交版本、Agent 及配置复用进行中或已完成的检视。失败、取消或部分完成时，重试会创建独立目录，只复制同版本的 state.json，由引擎核对指纹后决定能否恢复。版本变化时开启新检视。结束时核对报告版本和 CodeHub 当前版本，无法确认时不显示建议通过。已完成报告为历史快照，点击「检查新版本」可重新核对。
- 检视使用所选 Agent 作为主后端，并向 `review.py` 传入 `--fallback-backends codeagent,codex`。引擎可能自动切换至另一个后端，请确认两个后端均获准处理项目代码。
- 行为变化按场景展示 before、after 和 delta。意见优先按场景关联，其次按影响或变更关联。Ask 解释触发条件和误报可能，Plan 给出预期行为、修改步骤与 UT 建议。发送问题会将本条意见、相关行为、变更摘要、测试建议、可获取的同版本文件差异和最近六轮讨论交给发起检视时选定的 CLI。讨论不自动切换后端。工作台不会自动应用修改、发布评论或合入。
- 本机的 `.review/` 存放 SQLite 记录、讨论内容、报告和日志，报告可能含源代码。引擎默认在仓库根目录维护 `.fbr_cache` 索引缓存。原始报告保持独立，采纳与误报仅记录本地判断。下载只开放报告和发布载荷。不要共享本机配置、运行目录或缓存。
- 检视页从 `review.json` 读取风险分、复核状态和置信度。「完整报告」将特性检查、必选场景的 UT 引用或建议、已核实引用分别列出。实际测试结果需另行核实。只有 Markdown 时，无法从意见编号推断场景关联。
- 离线验证可运行 `npm test`。本机服务测试需另安装 `python -m pip install httpx`，然后运行 `python -m unittest discover -s tests -p "test_review*.py"`。测试使用临时目录与模拟 CLI，不访问生产项目。

## 本地字体

所有字体均从项目的 [public/fonts](./public/fonts) 加载。构建单文件版时会嵌入 WOFF2 和每个字族的 SIL OFL 1.1 许可证。日常开发无需安装字体或 Python。

| 用途 | 来源 | 打包范围 |
| --- | --- | --- |
| 封面、问候语和工作流标题 | [975 圆体 SC](https://github.com/lxgw/975Yuan) 26.207 | 固定标题文案，400 / 700 |
| 中文界面和正文 | [Noto Sans SC](https://github.com/google/fonts/tree/main/ofl/notosanssc) 2.004 | 源码中的中文和符号，可变字重 |
| 英文和品牌字 | [Plus Jakarta Sans](https://github.com/tokotype/PlusJakartaSans) | @fontsource-variable/plus-jakarta-sans 5.3.1 的 Latin 可变正体 |
| PR 和 DTS 编号、代码、数值输入和坐标刻度 | [Geist Mono](https://github.com/vercel/geist-font) | @fontsource-variable/geist-mono 5.3.1 的 Latin 可变正体 |

自定义输入和导入内容若包含子集以外的汉字，会使用设备上的中文字体。更新界面用字时可用 `fonttools` 和 `brotli` 重新生成中文子集。将原版 `NotoSansSC[wght].ttf` 另存为 `NotoSansSC.ttf`，与 `LXGW975YuanSC-400W.ttf`、`LXGW975YuanSC-700W.ttf` 放到同一目录。标题有改动时，先同步 [脚本](./scripts/subset-fonts.py) 中的 `DISPLAY`，再从 rf-demo 运行 `python scripts/subset-fonts.py <字体目录>` 并重新构建。

## React + TypeScript + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend enabling type-aware lint rules by installing `tsrs` and editing `.oxlintrc.json`:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "options": {
    "typeAware": true
  },
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

See the [Oxlint rules documentation](https://oxc.rs/docs/guide/usage/linter/rules) for the full list of rules and categories.
