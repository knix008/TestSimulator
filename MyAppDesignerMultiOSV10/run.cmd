@echo off
rem Runs MyAppDesigner as a desktop app straight from the sources (cargo xtask start).
rem No installer and no full build: the page is served from src/ (reload to see an edit); the first run compiles the desktop host once. Needs the Tauri CLI (cargo install tauri-cli).
setlocal
cd /d "%~dp0"
where cargo >nul 2>nul
if errorlevel 1 (
  echo cargo not found. Install Rust from https://rustup.rs and open a new terminal.
  pause
  exit /b 1
)
cargo xtask start %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" echo.& echo Failed with exit code %RC%.& pause
exit /b %RC%
