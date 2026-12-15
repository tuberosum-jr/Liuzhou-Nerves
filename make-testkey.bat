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
if "%~1"=="" goto interactive
"%NODE%" make-testkey.js %*
goto done
:interactive
set "APIKEY="
set /p "APIKEY=Enter API Key: "
if "%APIKEY%"=="" goto empty
set "PREFIX=LNTEST-"
set /p "PREFIX=Enter prefix (default LNTEST-): "
if "%PREFIX%"=="" set "PREFIX=LNTEST-"
set "WRITE=Y"
set /p "WRITE=Write testkey.txt? (Y/N, default Y): "
if /i "%WRITE%"=="N" (
  "%NODE%" make-testkey.js "%APIKEY%" --prefix "%PREFIX%"
) else (
  "%NODE%" make-testkey.js "%APIKEY%" --prefix "%PREFIX%" --write
  echo.
  echo   Done. testkey.txt was written next to server.js; restart the game server to load it.
)
goto done
:empty
echo   No API key entered.
:done
echo.
pause
