@echo off
rem Build the release: the Windows installer of MyNetMeetingServer (the server with its window,
rem MyNetMeetingServer_<version>_x64-setup.exe) and the server without a window (mymeetserver.exe),
rem both copied to this folder.
rem Needs Rust (cargo) and the Tauri CLI (cargo install tauri-cli --version "^2"). No Node.js.
setlocal
cd /d "%~dp0"
where cargo >nul 2>nul
if errorlevel 1 (
  echo cargo not found. Install Rust from https://rustup.rs and open a new terminal.
  exit /b 1
)
cargo tauri --version >nul 2>nul
if errorlevel 1 (
  echo Tauri CLI not found. Install it with:  cargo install tauri-cli --version "^2"
  exit /b 1
)
cargo xtask build win
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" echo.& echo Failed with exit code %RC%.
exit /b %RC%
