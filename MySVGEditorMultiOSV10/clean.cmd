@echo off
rem Remove build output (dist, release, test-results, src-tauri\gen, root installers). "clean.cmd all" also removes the Rust target folders.
rem Needs Rust (cargo); installers also need the Tauri CLI (cargo install tauri-cli). No Node.js.
setlocal
cd /d "%~dp0"
where cargo >nul 2>nul
if errorlevel 1 (
  echo cargo not found. Install Rust from https://rustup.rs and open a new terminal.
  exit /b 1
)
if /i "%~1"=="all" (cargo xtask clean --all) else (cargo xtask clean)
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" echo.& echo Failed with exit code %RC%.
exit /b %RC%
