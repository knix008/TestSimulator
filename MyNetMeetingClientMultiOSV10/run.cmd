@echo off
rem Run MyNetMeetingClient from the sources (debug build; the first run compiles everything).
rem   run.cmd                         the desktop app (window and tray icon)
rem   run.cmd --test-pattern          ... sharing a test picture instead of the screen
rem   run.cmd server [--test-pattern] the window-less server; opens the admin console in the browser
rem Needs Rust (cargo). No Node.js.
setlocal
cd /d "%~dp0"
where cargo >nul 2>nul
if errorlevel 1 (
  echo cargo not found. Install Rust from https://rustup.rs and open a new terminal.
  exit /b 1
)
if /i "%~1"=="server" (
  cargo xtask serve %2 %3 %4
) else (
  cargo xtask start %*
)
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" echo.& echo Failed with exit code %RC%.
exit /b %RC%
