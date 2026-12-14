@echo off
rem Double-click: start local preview server and open the browser.
rem Needs Node.js in PATH. Close this window (or Ctrl+C) to stop the server.

chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js not found. Install Node or add it to PATH.
  pause
  exit /b 1
)

node serve.mjs --open
if errorlevel 1 pause
