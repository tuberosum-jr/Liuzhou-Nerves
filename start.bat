@echo off
cd /d "%~dp0"
set "NODE=node"
if exist "%~dp0node\node.exe" set "NODE=%~dp0node\node.exe"
if /i "%NODE%"=="node" (
  where node >nul 2>nul
  if errorlevel 1 (
    echo.
    echo   [ERROR] Node.js not found.
    echo   Install Node.js 18+ from https://nodejs.org/ , or download the
    echo   portable release that includes node\node.exe.
    echo.
    pause
    exit /b 1
  )
)
netstat -ano | findstr /C:":7788" | findstr /C:"LISTENING" >nul
if not errorlevel 1 (
  echo Game is already running. Opening browser...
  start "" http://localhost:7788
  exit /b 0
)
echo.
echo   Liuzhou Nerves starting...  http://localhost:7788
echo   Keep this window open. Close it to stop the game.
echo.
start "" http://localhost:7788
"%NODE%" server.js
echo.
echo   Server stopped.
pause
