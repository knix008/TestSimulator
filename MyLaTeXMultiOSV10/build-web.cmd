@echo off
rem Web app -> MyLaTeX-Web-<version>.zip (here and in release/); the server for this system: unzip it and start mylatex-server.
rem Needs Rust (cargo) with the target wasm32-unknown-unknown. No Node.js.
setlocal
cd /d "%~dp0" || exit /b 1
where cargo >nul 2>nul
if errorlevel 1 (
  echo cargo not found. Install Rust from https://rustup.rs and open a new terminal.
  exit /b 1
)
cargo xtask build web %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" echo.& echo Failed with exit code %RC%.
exit /b %RC%
