# Liuzhou Nerves launcher (PowerShell)
# Usage: powershell -ExecutionPolicy Bypass -File .\start.ps1
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

$node = 'node'
$bundled = Join-Path $PSScriptRoot 'node\node.exe'
if (Test-Path -LiteralPath $bundled) { $node = $bundled }

if ($node -eq 'node' -and -not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host ''
  Write-Host '  [ERROR] Node.js 18+ is required. Install it from https://nodejs.org/' -ForegroundColor Red
  Write-Host '  or use the portable release that bundles node\node.exe.' -ForegroundColor Red
  Write-Host ''
  exit 1
}

Write-Host ''

# 自动选择空闲端口（避免与本体/其他实例的 7788 冲突）
$port = 7788
while ($port -le 7807) {
  $inUse = $null
  try { $inUse = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue } catch { $inUse = $null }
  if (-not $inUse) { break }
  $port += 1
}
if ($port -gt 7807) {
  Write-Host '  [ERROR] No free port in 7788-7807. Close some game servers and retry.' -ForegroundColor Red
  exit 1
}
$env:PORT = "$port"
Write-Host "  Liuzhou Nerves Expansion starting: http://localhost:$port" -ForegroundColor Cyan
Write-Host '  Keep this window open. Save data is stored in %APPDATA%\LiuzhouNerves.' -ForegroundColor DarkGray
Write-Host ''

Start-Process "http://localhost:$port"
& $node 'server.js'
