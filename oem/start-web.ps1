# Start DSH Web with the BidFlow overlay (tender check plugin + MCP tools) (development use).
# Keep this file ASCII-only: Windows PowerShell 5.1 misreads UTF-8 without BOM.
# The key is not stored in this repo. When BIDFLOW_MCP_KEY is unset, the dev key
# is read from the BidFlow project's local config.
param(
  [int]$Port = 5199,
  [string]$BidflowRoot = 'F:\A_GrWork\code\biao\17\yudao-boot-mini',
  [switch]$Open
)
$ErrorActionPreference = 'Stop'
if (-not $env:BIDFLOW_MCP_KEY) {
  $yaml = Join-Path $BidflowRoot 'yudao-server\src\main\resources\application-local.yaml'
  $line = Select-String -Path $yaml -Pattern '^\s+dev:\s*(bfmcp_\S+)' | Select-Object -First 1
  if (-not $line) { throw "yudao.bid.mcp.api-keys.dev not found in $yaml" }
  $env:BIDFLOW_MCP_KEY = $line.Matches[0].Groups[1].Value
}
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo
$webArgs = @('--import', 'tsx/esm', 'apps/cli/src/bin.ts', 'web', '--patch', './oem/bidflow.yml', '--port', "$Port")
if (-not $Open) { $webArgs += '--no-open' }
& node @webArgs
exit $LASTEXITCODE
