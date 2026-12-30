@echo off
rem Windows installer -> MyHangulDocs-Setup-<version>.exe (here and in release\)
rem Needs Rust (cargo) with the target wasm32-unknown-unknown and the Tauri CLI (cargo install tauri-cli). No Node.js.
setlocal
cd /d "%~dp0" || exit /b 1
where cargo >nul 2>nul
if errorlevel 1 (
  echo cargo not found. Install Rust from https://rustup.rs and open a new terminal.
  exit /b 1
)
cargo xtask build win %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" echo.& echo Failed with exit code %RC%.
exit /b %RC%
