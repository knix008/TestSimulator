@echo off
rem Every test, with a summary at the end.
rem   test.cmd --only rust,gui,desktop     test.cmd --filter table
rem Needs Rust (cargo) with the target wasm32-unknown-unknown. No Node.js.
setlocal
cd /d "%~dp0" || exit /b 1
where cargo >nul 2>nul
if errorlevel 1 (
  echo cargo not found. Install Rust from https://rustup.rs and open a new terminal.
  pause
  exit /b 1
)
cargo xtask test %*
set "RC=%ERRORLEVEL%"
pause
exit /b %RC%
