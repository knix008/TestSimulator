@echo off
rem Run MyVNCClient from the sources (debug build; the first run compiles everything).
rem   run.cmd                  the desktop app
rem   run.cmd web [--port N]   the web edition on http://localhost:5810/ with a test VNC server
rem                            to connect to (password secret12); needs Node.js
rem Needs Rust (cargo).
setlocal
cd /d "%~dp0"
where cargo >nul 2>nul
if errorlevel 1 (
  echo cargo not found. Install Rust from https://rustup.rs and open a new terminal.
  exit /b 1
)
if /i "%~1"=="web" (
  where node >nul 2>nul
  if errorlevel 1 (
    echo node not found. The web edition's file server needs Node.js 18+.
    exit /b 1
  )
  cargo xtask serve %2 %3
) else (
  cargo xtask start
)
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" echo.& echo Failed with exit code %RC%.
exit /b %RC%
