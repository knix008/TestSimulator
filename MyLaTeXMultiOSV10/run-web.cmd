@echo off
rem Runs MyLaTeX in your browser straight from the sources, with its server, on a free port. Ctrl+C stops.
rem Needs Rust (cargo) with the target wasm32-unknown-unknown. No Node.js.
setlocal
cd /d "%~dp0" || exit /b 1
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
