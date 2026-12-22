# Use an existing token or fetch one from the locally configured SSO service.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$configPath = Join-Path $root '.review/sso.local.json'
$config = if (Test-Path -LiteralPath $configPath) {
    Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
}

$python = Join-Path $root '.venv/Scripts/python.exe'
if (-not (Test-Path -LiteralPath $python)) { $python = 'python' }
$oldToken = $env:DTS_MCP_X_AUTH_TOKEN
$oldUrl = $env:DTS_MCP_URL
$oldFiles = $env:DTS_FILE_BASE_URL
Push-Location -LiteralPath $root
try {
    if (-not $oldUrl) { $env:DTS_MCP_URL = $config.dts_mcp_url }
    if (-not $oldFiles) { $env:DTS_FILE_BASE_URL = $config.dts_file_base_url }
    if (-not $env:DTS_MCP_URL) { throw 'Set DTS_MCP_URL or dts_mcp_url in .review/sso.local.json.' }
    if (-not $oldToken) {
        $uri = [uri]$config.sso_url
        if (-not $uri.IsAbsoluteUri -or $uri.Scheme -ne 'https') { throw 'Configure an HTTPS sso_url.' }
        $account = $config.account
        $password = $config.password
        if (-not $account -or -not $password) {
            $credential = Get-Credential -Message "DTS sign-in for $($uri.Host)"
            $account = $credential.UserName
            $password = $credential.GetNetworkCredential().Password
        }
        $body = @{ account = $account; password = $password } | ConvertTo-Json -Compress
        $response = Invoke-RestMethod -Uri $uri -Method Post -Body $body -ContentType 'application/json; charset=utf-8' -MaximumRedirection 0
        if ($response.status -ne 'ok' -or -not $response.result.token) { throw 'SSO did not return a token.' }
        $env:DTS_MCP_X_AUTH_TOKEN = $response.result.token
    }
    & $python -m bridge.service
    if ($LASTEXITCODE -ne 0) { throw "Bridge exited with code $LASTEXITCODE." }
} finally {
    $env:DTS_MCP_X_AUTH_TOKEN = $oldToken
    $env:DTS_MCP_URL = $oldUrl
    $env:DTS_FILE_BASE_URL = $oldFiles
    Pop-Location
}
