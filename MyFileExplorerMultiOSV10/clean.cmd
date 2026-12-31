@echo off
rem Removes what builds made: installers and programs.
rem clean.cmd --all also removes the compiler's cache (target); the next build is then slow.
rem Needs Rust (cargo) and no other language.
setlocal
cd /d "%~dp0" || exit /b 1
where cargo >nul 2>nul
if errorlevel 1 (
  echo cargo not found. Install Rust from https://rustup.rs and open a new terminal.
  set "RC=1"
  goto end
)
cargo xtask clean %*
set "RC=%ERRORLEVEL%"
rem The command cannot delete its own file while it runs.
if /i "%~1"=="--all" if exist target\ rmdir /s /q target
if /i "%~1"=="--all" if exist target\ set "RC=1"
:end
rem Started by a double click, the window would close before anything could be read.
set "LINE=%CMDCMDLINE:"=%"
if not "%LINE:/c =%"=="%LINE%" if "%LINE:~-1%"==" " pause
exit /b %RC%
