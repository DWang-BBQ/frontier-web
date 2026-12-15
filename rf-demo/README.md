# Frontier RF · 射频研发工作台

本轮是单机前端原型。浏览器负责保存模拟任务，切换 Linux 调试只改变新任务的执行环境标签，不会发起远程连接、发布或操作硬件。FIR 采用浏览器内窗函数法演示，PA 示例曲线和 KPI 分别构造，仅用于验证工作流。请用非敏感样例试用 CSV 导入，文件数据会保存到浏览器本地存储中。

- 直接打开 [dist/Frontier-RF.html](./dist/Frontier-RF.html) 体验单文件版。该文件由构建生成，可以单独复制。不同浏览器、地址与离线文件的记录各自独立。
- 研发环境使用 Node.js 24。首次安装依赖运行 `npm ci`，然后 `npm run dev`。用 `npm test`、`npm run lint` 和 `npm run build` 验证与打包。
- 首页进入 Chat 或 Workflow，也可从左侧直达各工具。用 `Ctrl+K` 搜索工具、工单、运行、Skill 和资料，按 `Esc` 关闭详情。试用建议见[设计说明](../implementation_plan_v2.md)。
- 代码开发的 Review 和 DT 门禁可分别执行。Graphify 展示内置示例模块，BBIT 日志来自模拟射频 UT。CP 分析用虚拟扫功率数据演示 LMBA 两路输入的幅相关系。所有示例均未连接实际仓库、板卡或供方数据源。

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
