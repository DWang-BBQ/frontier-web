# DTS 接口适配说明

## 从单据到走单表单

`bridge/dts/service.py` 兼容字符串和对象形式的 `dtsStatus`，根据 `flowConfig` 和 `currentNodeData` 解析当前节点动作、字段、联动规则和草稿。初值从节点历史、当前节点默认值和当前字段值依次合并。前端在节点匹配时应用草稿，处理人不同会提示复核。

`src/dts/dependency.ts` 解析跨字段和跨层级依赖。选项查询在 `src/dts/requestQueue.ts` 中串行执行，按字段、父项、选中值和产品类型去重。动态下拉和级联分别由 `DtsSearchableSelect` 和 `DtsCascader` 渲染。

## MCP 参数顺序

| 工具 | arg0 | arg1 | arg2 | arg3 |
|---|---|---|---|---|
| `getTicket` | 单号 | — | — | — |
| `getDependencySelect` | 字段编码 | 父项列表 | 当前选中值 | — |
| `saveExcuteDraft` | 单号 | `false` | 字段列表 | 流程配置编号 |
| `executeTicket` | 单号 | 流程配置编号 | `false` | 字段列表 |

保存和提交共用单据锁。Bridge 在写入前重新读取单据，校验最新状态并提取 `flowBaseInfo.flowConfigId`。字段列表的第一项是 `eventNo`，其余每项保留 `fieldId` 和 `value`。动作冲突、目标节点变化或流程配置缺失时停止写入。

## 验证边界

服务契约测试用模拟 MCP 校验参数和失败分支。浏览器测试使用仓库内样例及模拟响应。自动化测试不验证生产账号权限、SSO 可用性或真实写入结果。
