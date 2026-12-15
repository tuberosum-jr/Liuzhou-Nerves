@echo off
cd /d "%~dp0"
where powershell >nul 2>nul
if errorlevel 1 (
  echo PowerShell not found. Run make-package.ps1 from a PowerShell window instead.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0make-package.ps1"
echo.
pause