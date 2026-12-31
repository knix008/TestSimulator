@echo off
rem Runs every test and sums them up at the end.
rem For one group only: test.cmd unit    (or project, desktop, views, ...)
rem Needs Rust (cargo) and no other language.
setlocal
cd /d "%~dp0" || exit /b 1
where cargo >nul 2>nul
if errorlevel 1 (
  echo cargo not found. Install Rust from https://rustup.rs and open a new terminal.
  set "RC=1"
  goto end
)
cargo xtask test %*
set "RC=%ERRORLEVEL%"
:end
rem Started by a double click, the window would close before anything could be read.
set "LINE=%CMDCMDLINE:"=%"
if not "%LINE:/c =%"=="%LINE%" if "%LINE:~-1%"==" " pause
exit /b %RC%
