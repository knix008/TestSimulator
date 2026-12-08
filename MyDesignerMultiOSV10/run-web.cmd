@echo off
rem Runs MyDesigner in your browser straight from the sources (cargo xtask serve --open).
rem No installer and no full build: src/ is served as it is on a free port and the browser opens it. Ctrl+C stops.
setlocal
cd /d "%~dp0"
where cargo >nul 2>nul
if errorlevel 1 (
  echo cargo not found. Install Rust from https://rustup.rs and open a new terminal.
  pause
  exit /b 1
)
cargo xtask serve --open %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" echo.& echo Failed with exit code %RC%.& pause
exit /b %RC%
