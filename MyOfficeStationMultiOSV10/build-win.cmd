@echo off
rem Both programs, each with an installer of its own (build-main-win.cmd and build-camera-win.cmd make one)
rem Needs Rust (cargo); installers also need the Tauri CLI (cargo install tauri-cli). No Node.js.
setlocal
cd /d "%~dp0"
where cargo >nul 2>nul
if errorlevel 1 (
  echo cargo not found. Install Rust from https://rustup.rs and open a new terminal.
  exit /b 1
)
cargo xtask build win %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" echo.& echo Failed with exit code %RC%.
exit /b %RC%
