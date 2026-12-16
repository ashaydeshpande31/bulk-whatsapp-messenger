@echo off
title Bulk Messenger - close this window to stop the app
cd /d "%~dp0"
if not exist ".env" (
  echo The .env file is missing. Copy .env.example to .env and set your API_KEY first.
  pause
  exit /b
)
if not exist "node_modules" (
  echo First run: installing, please wait a few minutes...
  call npm install
)
echo Starting Bulk Messenger. Your browser will open in a few seconds.
start "" cmd /c "timeout /t 6 /nobreak >nul & start http://localhost:4000"
call npm start
echo.
echo The app stopped. Read the message above, then press any key.
pause
