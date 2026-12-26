# 打包成便携离线版：make-package.ps1
# 产物：dist\LiuzhouNerves-win64\ 目录 + dist\LiuzhouNerves-win64.zip
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$dist = Join-Path $root 'dist'
$out = Join-Path $env:TEMP 'LiuzhouNerves-build'   # 暂存到临时目录，避免 dist 目录被占用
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

# 游戏文件（不含存档、配置、测试密钥）
Copy-Item (Join-Path $root 'server.js') $out
Copy-Item (Join-Path $root 'lib') $out -Recurse
Copy-Item (Join-Path $root 'web-server.js') $out
if (Test-Path (Join-Path $root 'docs')) { Copy-Item (Join-Path $root 'docs') $out -Recurse }
Copy-Item (Join-Path $root 'public') $out -Recurse
# 只保留开源仿宋字体 Fandol Fang（附 COPYING/README）；Windows 系统字体 .ttf 不随包分发
Get-ChildItem (Join-Path $out 'public\fonts') -Filter '*.ttf' -ErrorAction SilentlyContinue | Remove-Item -Force
Copy-Item (Join-Path $root 'reset.bat') $out
Copy-Item (Join-Path $root 'make-testkey.js') $out
Copy-Item (Join-Path $root 'make-testkey.bat') $out
Copy-Item $nodeExe (Join-Path $out 'node\node.exe')

# 启动器
$startBat = @'
@echo off
cd /d "%~dp0"
set "NODE=%~dp0node\node.exe"
if not exist "%NODE%" set "NODE=node"
set "PORT=7788"
:findport
netstat -ano | findstr /C:":%PORT% " | findstr /C:"LISTENING" >nul
if not errorlevel 1 (
  set /a PORT+=1
  if %PORT% GTR 7807 goto noport
  goto findport
)
echo Starting Liuzhou Nerves Expansion server on http://localhost:%PORT% ...
start "Liuzhou Nerves Expansion Server" /min "%NODE%" server.js
timeout /t 2 >nul
start "" http://localhost:%PORT%
exit /b 0
:noport
echo No free port in 7788-7807. Close some game servers and retry.
pause
exit /b 1
'@
[IO.File]::WriteAllText((Join-Path $out 'start.bat'), ($startBat -replace "`r?`n", "`r`n"), (New-Object System.Text.ASCIIEncoding))

# 使用说明
$readme = @'
柳州模拟器 · Liuzhou Nerves Expansion（便携离线版 V0.0.7-alpha-1227（Rotary Tiller））
================================================

对应本体：Liuzhou Nerves V1.4.16-alpha-1227（Cryo Pump）
  - 进入游戏先选择科室：精神科沿用本体 V1.4.16-alpha-1227
  - 非精神科（含全科、预设专科、自定义科室）基础用药/处置/检查由 LLM 生成，需要 API Key；首次生成请耐心等待
  - 启动器会自动寻找空闲端口（7788 起），不会打开到别的游戏实例；实际地址以启动窗口/自动打开的浏览器为准

字体说明
  - 含开源仿宋字体 Fandol Fang（GPLv3 + 字体例外），许可与说明见 public/fonts/COPYING、README
  - 黑体/华文中宋使用系统自带字体；本包不含 Windows 系统字体文件

一、怎么玩
  1. 解压整个文件夹到任意位置（不要只解压 zip 里的部分文件）
  2. 双击 start.bat
  3. 浏览器会自动打开 http://localhost:7788
  4. 关闭弹出的“Liuzhou Nerves Server”黑窗口即停止游戏

二、离线说明
  - 不填 API Key：可离线游玩，但 AI 病例、处方点评、用药助手、
    量表评定等功能不可用或降级，体验不完整。
  - 想用完整功能：在欢迎窗口填自己的 API Key，或使用管理员提供的测试密钥。
  - API Key 只保存在本机 config.json，不会上传到第三方。

三、重置与清理
  - reset.bat：清空进度（含 API Key）
  - 存档在 %APPDATA%\LiuzhouNerves（save.json / config.json / saves/）
  - 删除整个文件夹即为彻底卸载

四、管理员：生成测试密钥
  - 双击 make-testkey.bat，按提示输入前缀和 API Key
  - 生成 testkey.txt 后重启游戏，测试者选项即可使用

五、常见问题
  - 双击没反应：确认 node\node.exe 存在；被杀毒软件拦截时请放行
  - 端口被占用（EADDRINUSE）：说明已有一个实例在运行，直接刷新浏览器
  - 浏览器没自动打开：手动访问 http://localhost:7788

本游戏为模拟内容，不构成任何医疗建议。

六、图片声明
  - 背景图片来源于网络/动画截图，版权归原作者及权利方所有
  - 仅作个人学习与非商业演示；如涉侵权请联系删除，我们深表歉意

七、联系与申请测试密钥
  - 邮箱：huangjr26@outlook.com、tuberosum@foxmail.com
  - 申请测试密钥或有反馈意见可发邮件；不常查看邮箱，建议两个邮箱都发一遍
  - 申请测试密钥请提供通信方式和个人基本信息（称呼、所在地区/学校或单位、申请用途等）
'@
[IO.File]::WriteAllText((Join-Path $out '使用说明.txt'), ($readme -replace "`r?`n", "`r`n"), (New-Object System.Text.UTF8Encoding($true)))

# 压缩
$verLine = (Select-String -Path (Join-Path $root 'server.js') -Pattern "const APP_VERSION = '([^']+)'" | Select-Object -First 1)
$ver = if ($verLine) { $verLine.Matches[0].Groups[1].Value } else { 'V0.0.0' }
Get-ChildItem $dist -Filter 'LiuzhouNerves*.zip' -ErrorAction SilentlyContinue | Remove-Item -Force
$zip = Join-Path $dist ("LiuzhouNerves-Expansion-win64-$ver.zip")
Add-Content -Path (Join-Path $out '使用说明.txt') -Value ("版本：" + $ver) -Encoding UTF8
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path (Join-Path $out '*') -DestinationPath $zip -CompressionLevel Optimal
"打包完成：$zip（$([math]::Round((Get-Item $zip).Length/1MB,1)) MB）"
