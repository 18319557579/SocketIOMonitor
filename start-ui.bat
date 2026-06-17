@echo off
setlocal
cd /d "%~dp0"

where npm >nul 2>nul
if errorlevel 1 (
  echo npm not found. Please install Node.js 18+ first.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Installing dependencies...
  call npm install
  if errorlevel 1 (
    echo npm install failed.
    pause
    exit /b 1
  )
)

netstat -ano | findstr /R /C:":8787 .*LISTENING" >nul 2>nul
if not errorlevel 1 (
  echo Socket.IO Monitor already appears to be running on port 8787.
  start "" http://localhost:8787
  pause
  exit /b 0
)

start "" cmd /c "timeout /t 2 >nul & start "" http://localhost:8787"

echo Starting Socket.IO Monitor...
echo Close this window or press Ctrl+C to stop the monitor.
call npm run ui

pause
