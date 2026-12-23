@echo off
rem Every test: the Rust parts, the pages, and the real program. With a summary at the end.
rem   test.cmd logic,gui     only some parts (logic, gui, rust, desktop)
rem Needs Rust; the tests of the pages and the program also need Node.js.
setlocal
cd /d "%~dp0"
where cargo >nul 2>nul
if errorlevel 1 (
  echo cargo was not found. Install Rust from https://rustup.rs and open a new terminal.
  exit /b 1
)
cargo xtask test %*
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" echo.& echo Failed with exit code %RC%.
exit /b %RC%
