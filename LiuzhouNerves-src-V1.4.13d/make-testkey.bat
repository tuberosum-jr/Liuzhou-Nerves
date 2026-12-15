@echo off
cd /d "%~dp0"
set "NODE=node"
if exist "%~dp0node\node.exe" set "NODE=%~dp0node\node.exe"
if /i "%NODE%"=="node" (
  where node >nul 2>nul
  if errorlevel 1 (
    echo Node.js not found. Install Node.js 18+ or use the portable release.
    pause
    exit /b 1
  )
)
echo.
echo   Make test key (prefix + '#' + obfuscated API key)
echo.
"%NODE%" make-testkey.js %*
pause
