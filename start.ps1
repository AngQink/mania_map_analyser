$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "[Error] Node.js was not found." -ForegroundColor Red
    Write-Host "Please install Node.js 18 or newer from https://nodejs.org/"
    Read-Host "Press Enter to exit"
    exit 1
}

Write-Host "============================================" -ForegroundColor Cyan
Write-Host "  Mania Map Analyser" -ForegroundColor White
Write-Host "  4K map difficulty / pattern analyser" -ForegroundColor White
Write-Host "============================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "Starting server. Your browser will open automatically."
Write-Host "Close this window or press Ctrl+C to stop."
Write-Host ""

node server.js

