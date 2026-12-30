@echo off
rem Runs MyHangulDocs as a desktop program straight from the sources.
rem The page is served from src/ (reload to see an edit); the first run compiles the program once.
rem Needs Rust (cargo) with the target wasm32-unknown-unknown and the Tauri CLI (cargo install tauri-cli). No Node.js.
setlocal
cd /d "%~dp0" || exit /b 1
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
