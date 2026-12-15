@echo off
rem Build the release: the Windows installer (MyNetMeetingClient_<version>_x64-setup.exe), copied to this
rem folder. The installer carries the window-less server too.
rem   build.cmd       the installer
rem   build.cmd web   the page files only -> MyNetMeetingClient-Web_<version>.zip
rem Needs Rust (cargo) and the Tauri CLI (cargo install tauri-cli --version "^2"). No Node.js.
setlocal
cd /d "%~dp0"
where cargo >nul 2>nul
if errorlevel 1 (
  echo cargo not found. Install Rust from https://rustup.rs and open a new terminal.
  exit /b 1
)
set "KIND=%~1"
if "%KIND%"=="" set "KIND=win"
if /i not "%KIND%"=="web" (
  cargo tauri --version >nul 2>nul
  if errorlevel 1 (
    echo Tauri CLI not found. Install it with:  cargo install tauri-cli --version "^2"
    exit /b 1
  )
)
cargo xtask build %KIND%
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" echo.& echo Failed with exit code %RC%.
exit /b %RC%
