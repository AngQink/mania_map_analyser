@echo off
cd /d "%~dp0"

node --version >nul 2>nul
if errorlevel 1 (
    echo [Error] Node.js was not found.
    echo Please install Node.js 18 or newer from:
    echo https://nodejs.org/
    echo.
    pause
    exit /b 1
)

title Mania Map Analyser
echo ============================================
echo   Mania Map Analyser
echo   4K map difficulty / pattern analyser
echo ============================================
echo.
echo Starting server. Your browser will open automatically.
echo Close this window or press Ctrl+C to stop.
echo.

node server.js

pause
