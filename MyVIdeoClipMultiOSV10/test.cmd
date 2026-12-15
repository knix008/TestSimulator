@echo off
rem Runs every test with a coloured summary (cargo xtask test). Options pass through, e.g. test.cmd --only js,rust
setlocal
cd /d "%~dp0"
where cargo >nul 2>nul
if errorlevel 1 (
  echo cargo not found. Install Rust from https://rustup.rs and open a new terminal.
  pause
  exit /b 1
)
cargo xtask test %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" echo.& echo Failed with exit code %RC%.& pause
exit /b %RC%
