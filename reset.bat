@echo off
cd /d "%~dp0"
echo.
echo   Liuzhou Nerves - reset data
echo.
curl -s -o nul -X POST "http://localhost:7788/api/reset" -H "Content-Type: application/json" -d "{\"full\":true}"
if errorlevel 1 goto offline
echo   Server reset OK: progress cleared, API key removed.
echo   Refresh http://localhost:7788
goto done
:offline
del /q "%APPDATA%\LiuzhouNerves\save.json" 2>nul
del /q "%APPDATA%\LiuzhouNerves\config.json" 2>nul
rmdir /s /q "%APPDATA%\LiuzhouNerves\saves" 2>nul
del /q "save.json" 2>nul
del /q "config.json" 2>nul
echo   Server not running; saves deleted from %APPDATA%\LiuzhouNerves
echo   Double-click start.bat to begin a new game.
:done
echo.
pause
