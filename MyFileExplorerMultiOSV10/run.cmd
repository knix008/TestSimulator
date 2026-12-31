@echo off
rem Builds the program from source and starts it, with your own settings.
rem A copy that is already running ends first. To open a folder: run.cmd folder
rem Needs Rust (cargo) and no other language.
setlocal
cd /d "%~dp0" || exit /b 1
where cargo >nul 2>nul
if errorlevel 1 (
  echo cargo not found. Install Rust from https://rustup.rs and open a new terminal.
  set "RC=1"
  goto end
)
cargo xtask run %*
set "RC=%ERRORLEVEL%"
:end
rem Started by a double click, the window would close before anything could be read.
if "%RC%"=="0" exit /b 0
set "LINE=%CMDCMDLINE:"=%"
if not "%LINE:/c =%"=="%LINE%" if "%LINE:~-1%"==" " pause
exit /b %RC%
