@echo off
rem Web server myonul-web.exe, copied to this folder
rem Needs Rust only (https://rustup.rs). The Tauri command line is installed the first time.
setlocal
cd /d "%~dp0"
where cargo >nul 2>nul
if errorlevel 1 (
  echo cargo was not found. Install Rust from https://rustup.rs and open a new terminal.
  exit /b 1
)
cargo xtask build web %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" echo.& echo Failed with exit code %RC%.
exit /b %RC%
