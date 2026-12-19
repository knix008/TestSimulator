@echo off
rem Runs every test of MyOmniDocs (cargo xtask test): coloured, in columns, with a summary at the end.
rem   test.cmd --only rust,gui     test.cmd --filter table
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
pause
exit /b %RC%
