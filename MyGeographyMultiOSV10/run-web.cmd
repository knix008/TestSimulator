@echo off
rem Development: the web version with its page from the sources
rem Needs Rust (cargo); installers also need the Tauri CLI (cargo install tauri-cli). No Node.js.
setlocal
cd /d "%~dp0"
where cargo >nul 2>nul
if errorlevel 1 (
  echo cargo not found. Install Rust from https://rustup.rs and open a new terminal.
  exit /b 1
)
cargo xtask serve %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" echo.& echo Failed with exit code %RC%.
exit /b %RC%
