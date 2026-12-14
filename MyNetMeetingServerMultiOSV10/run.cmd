@echo off
rem Run MyNetMeetingServer from the sources (debug build; the first run compiles everything).
rem   run.cmd                    the server with its window (and tray icon)
rem   run.cmd headless [args]    the server without a window; args: see mymeetserver --help
rem                              (e.g. run.cmd headless --admin-password pw, then https://localhost:47800/admin/)
setlocal
cd /d "%~dp0"
where cargo >nul 2>nul
if errorlevel 1 (
  echo cargo not found. Install Rust from https://rustup.rs and open a new terminal.
  exit /b 1
)
if /i "%~1"=="headless" (
  shift
  cargo xtask serve %1 %2 %3 %4 %5 %6 %7 %8 %9
) else (
  cargo xtask start
)
exit /b %ERRORLEVEL%
