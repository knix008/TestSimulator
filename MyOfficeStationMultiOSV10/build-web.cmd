@echo off
rem Web server, server and controller -> MyOfficeStation-Web-, -Server- and -Controller-<version>-<os> (here and in release)
rem Needs Rust (cargo); installers also need the Tauri CLI (cargo install tauri-cli). No Node.js.
setlocal
cd /d "%~dp0"
where cargo >nul 2>nul
if errorlevel 1 (
  echo cargo not found. Install Rust from https://rustup.rs and open a new terminal.
  exit /b 1
)
cargo xtask build web %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" echo.& echo Failed with exit code %RC%.
exit /b %RC%
