@echo off
rem Web app -> MySVGEditor-Web-<version>.zip (here and in release\); unzip on any web server
rem Needs Rust (cargo); installers also need the Tauri CLI (cargo install tauri-cli). No Node.js.
setlocal
cd /d "%~dp0"
where cargo >nul 2>nul
if errorlevel 1 (
  echo cargo not found. Install Rust from https://rustup.rs and open a new terminal.
  exit /b 1
)
cargo xtask build web %*
exit /b %ERRORLEVEL%
