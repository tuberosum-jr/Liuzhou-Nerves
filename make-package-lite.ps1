# 打包精简版（<50MB）：去掉背景源图，其余与完整版一致
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$dist = Join-Path $root 'dist'
$out = Join-Path $env:TEMP 'LiuzhouNerves-lite-build'
# 自动寻找 Node：优先本地 node\node.exe，其次 PATH 中的 node
$nodeExe = Join-Path $root 'node\node.exe'
if (-not (Test-Path $nodeExe)) {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd) { $nodeExe = $cmd.Source }
}
if (-not (Test-Path $nodeExe)) { throw '找不到 node.exe：请先安装 Node.js 或设置 NODE 环境变量' }

if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force -Path $out | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $out 'node') | Out-Null

Copy-Item (Join-Path $root 'server.js') $out
Copy-Item (Join-Path $root 'public') $out -Recurse
Copy-Item (Join-Path $root 'reset.bat') $out
Copy-Item (Join-Path $root 'make-testkey.js') $out
Copy-Item (Join-Path $root 'make-testkey.bat') $out
Copy-Item $nodeExe (Join-Path $out 'node\node.exe')
# 只保留开源仿宋字体 Fandol Fang（附 COPYING/README）；Windows 系统字体 .ttf 不随包分发
Get-ChildItem (Join-Path $out 'public\fonts') -Filter '*.ttf' -ErrorAction SilentlyContinue | Remove-Item -Force
# 去掉未使用的背景源图
$unusedBg = Join-Path $out 'public\bg\4-src.jpg'
if (Test-Path $unusedBg) { Remove-Item $unusedBg -Force }

$startBat = @'
@echo off
cd /d "%~dp0"
set "NODE=%~dp0node\node.exe"
if not exist "%NODE%" set "NODE=node"
netstat -ano | findstr /C:":7788" | findstr /C:"LISTENING" >nul
if not errorlevel 1 (
  echo Game is already running. Opening browser...
  start "" http://localhost:7788
  exit /b 0
)
echo Starting Liuzhou Nerves server...
start "Liuzhou Nerves Server" /min "%NODE%" server.js
timeout /t 2 >nul
start "" http://localhost:7788
exit /b 0
'@
[IO.File]::WriteAllText((Join-Path $out 'start.bat'), ($startBat -replace "`r?`n", "`r`n"), (New-Object System.Text.ASCIIEncoding))

$readme = @'
柳州模拟器 · Liuzhou Nerves（便携精简版）
================================================

此版本为标准便携版的精简包：去掉了未使用的背景源图，其余与标准版一致。
含开源仿宋字体 Fandol Fang（GPLv3 + 字体例外，见 public/fonts/COPYING、README）；
黑体/华文中宋使用系统自带字体，本包不含 Windows 系统字体文件。

启动：双击 start.bat
存档：%APPDATA%\LiuzhouNerves（覆盖游戏文件夹不丢档）
重置：reset.bat

本游戏为模拟内容，不构成任何医疗建议。
'@
[IO.File]::WriteAllText((Join-Path $out '使用说明.txt'), ($readme -replace "`r?`n", "`r`n"), (New-Object System.Text.UTF8Encoding($true)))

$verLine = (Select-String -Path (Join-Path $root 'server.js') -Pattern "const APP_VERSION = '([^']+)'" | Select-Object -First 1)
$ver = if ($verLine) { $verLine.Matches[0].Groups[1].Value } else { 'V0.0.0' }
Add-Content -Path (Join-Path $out '使用说明.txt') -Value ("`r`n版本：" + $ver + "（精简版）") -Encoding UTF8

$zip = Join-Path $dist ("LiuzhouNerves-win64-$ver-lite.zip")
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path (Join-Path $out '*') -DestinationPath $zip -CompressionLevel Optimal
$mb = [math]::Round((Get-Item $zip).Length / 1MB, 1)
"打包完成：$zip（$mb MB）"
if ($mb -ge 50) { Write-Warning "超过 50MB，请继续精简字体或资源" }
