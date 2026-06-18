@echo off
setlocal
cd /d "%~dp0"

if not exist "%~dp0start-ui.vbs" (
  echo start-ui.vbs not found.
  pause
  exit /b 1
)

start "" wscript.exe "%~dp0start-ui.vbs"
exit /b 0
