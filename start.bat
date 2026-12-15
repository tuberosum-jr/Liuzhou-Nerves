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
set "PORT=7788"
:findport
netstat -ano | findstr /C:":%PORT% " | findstr /C:"LISTENING" >nul
if not errorlevel 1 (
  set /a PORT+=1
  if %PORT% GTR 7807 goto noport
  goto findport
)
echo.
echo   Liuzhou Nerves Expansion starting...  http://localhost:%PORT%
echo   Keep this window open. Close it to stop the game.
echo.
start "" http://localhost:%PORT%
"%NODE%" server.js
echo.
echo   Server stopped.
pause
exit /b 0
:noport
echo.
echo   [ERROR] No free port in 7788-7807. Close some game servers and retry.
echo.
pause
exit /b 1
