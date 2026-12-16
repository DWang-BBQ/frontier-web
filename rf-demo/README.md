# Frontier RF · 射频研发工作台

本轮是单机前端原型。浏览器负责保存模拟任务，切换 Linux 调试只改变新任务的执行环境标签，不会发起远程连接、发布或操作硬件。FIR 采用浏览器内窗函数法演示，PA 示例曲线和 KPI 分别构造，仅用于验证工作流。请用非敏感样例试用 CSV 导入，文件数据会保存到浏览器本地存储中。

- 直接打开 [dist/Frontier-RF.html](./dist/Frontier-RF.html) 体验单文件版。该文件由构建生成，可以单独复制。不同浏览器、地址与离线文件的记录各自独立。
- 打开或刷新首页时，Frontier 标志会短暂出现。点击、按键或滚动均可跳过。直接进入其他页面、站内返回首页或启用系统的“减少动态效果”时，会跳过片头。
- 研发环境使用 Node.js 24。首次安装依赖运行 `npm ci`，然后 `npm run dev`。用 `npm test`、`npm run lint` 和 `npm run build` 验证与打包。
- 首页进入 Chat 或 Workflow，也可从左侧直达各工具。用 `Ctrl+K` 搜索工具、工单、运行、Skill 和资料，按 `Esc` 关闭详情。试用建议见[设计说明](../implementation_plan_v2.md)。
- 在智能对话或工作流里，输入 `/` 选择工具，点 `+` 关联工单。按 `Enter` 发送或生成计划，按 `Shift+Enter` 换行。智能对话使用本地规则，试试“对 ISS-048 做 Review”，再发“再做 DT”，点“转到工作流”查看带工单的计划。对话在页面内切换时保留，刷新后清空。麦克风与声波按钮只演示示例文字，不采集音频。
- 代码开发的 Review 和 DT 门禁可分别执行。Graphify 展示内置示例模块，BBIT 日志来自模拟射频 UT。CP 分析用虚拟扫功率数据演示 LMBA 两路输入的幅相关系。所有示例均未连接实际仓库、板卡或供方数据源。

## 本地字体

所有字体均从项目的 [public/fonts](./public/fonts) 加载。构建单文件版时会嵌入 WOFF2 和每个字族的 SIL OFL 1.1 许可证。日常开发无需安装字体或 Python。

| 用途 | 来源 | 打包范围 |
| --- | --- | --- |
| 封面、问候语和工作流标题 | [975 圆体 SC](https://github.com/lxgw/975Yuan) 26.207 | 固定标题文案，400 / 700 |
| 中文界面和正文 | [Noto Sans SC](https://github.com/google/fonts/tree/main/ofl/notosanssc) 2.004 | 源码中的中文和符号，可变字重 |
| 英文和品牌字 | [Plus Jakarta Sans](https://github.com/tokotype/PlusJakartaSans) | @fontsource-variable/plus-jakarta-sans 5.3.1 的 Latin 可变正体 |
| 工单号、代码、数值输入和坐标刻度 | [Geist Mono](https://github.com/vercel/geist-font) | @fontsource-variable/geist-mono 5.3.1 的 Latin 可变正体 |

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
