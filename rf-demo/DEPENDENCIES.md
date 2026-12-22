# 开发和验证环境

在 `rf-demo` 下使用 Node.js 24 或更新版本、npm 和 Python 3.12。依赖版本由 `package-lock.json` 和 `bridge/requirements.txt` 管理。Windows 可用以下命令初始化。

```powershell
npm ci
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r bridge/requirements.txt httpx
```

浏览器测试默认使用本机 Edge。可以将 `PW_CHANNEL` 设为 `chrome` 使用已安装的 Chrome。测试服务默认绑定 `127.0.0.1:5174`，如遇端口占用可设置 `PW_PORT`。开发和测试使用不同的 Vite 缓存目录。

| 命令 | 验证范围 |
|---|---|
| `npm run test:dt` | DTS 业务测试、DT 和 DTS 服务测试、组件、浏览器及用例映射 |
| `npm run test:all` | 全量 Node 和 Python 测试、组件、浏览器、用例映射、静态检查和构建 |
| `npm run test:traceability` | 核对 `features.json` 的源码引用，并检查上次浏览器报告中的对应测试 |

Python 测试优先使用项目下的 `.venv`。浏览器测试在预热和每个用例中拦截 API 请求。无需生产地址或登录凭据。Playwright 报告保存在 `reports/playwright/`。

## 可选的 DTS 登录

常规启动方式见 [README](./README.md)。如需通过 SSO 获取新令牌，在本机创建已被 Git 忽略的 `.review/sso.local.json`，用组织批准的服务地址替换示例。

```json
{
  "sso_url": "https://sso.example.com/token",
  "dts_mcp_url": "https://mcp.example.com/dts",
  "dts_file_base_url": "https://files.example.com"
}
```

运行 `.\scripts\start_dts_bridge.ps1`，按提示输入凭据。建议使用交互登录，避免保存密码。也可预先提供 `DTS_MCP_URL`、`DTS_MCP_X_AUTH_TOKEN` 和可选的 `DTS_FILE_BASE_URL` 跳过 SSO。脚本退出后恢复原有环境变量。
