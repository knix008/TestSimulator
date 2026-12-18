@echo off
rem Run MyNetMeetingClient from the sources (debug build; the first run compiles everything).
rem   run.cmd                         the desktop app (any number can run at once)
rem   run.cmd --test-pattern          ... sharing a test picture instead of the screen
rem   run.cmd server [--test-pattern] the window-less server; opens the admin console in the browser
rem The desktop app keeps its settings in %APPDATA%\MyNetMeeting-dev (MYMEET_CONFIG_DIR to change), apart from
rem an installed copy. Each further copy started at once takes its own folder (MyNetMeeting-dev-2, -3, ...).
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
