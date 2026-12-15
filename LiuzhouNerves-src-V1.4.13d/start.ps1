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
Write-Host '  Liuzhou Nerves starting: http://localhost:7788' -ForegroundColor Cyan
Write-Host '  Keep this window open. Save data is stored in %APPDATA%\LiuzhouNerves.' -ForegroundColor DarkGray
Write-Host ''

Start-Process 'http://localhost:7788'
& $node 'server.js'
