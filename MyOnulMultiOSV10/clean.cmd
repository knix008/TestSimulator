@echo off
rem Clean the project back to its sources: everything builds and test runs leave behind.
rem   web-dist, src-tauri\gen, the Rust build folders, test\node_modules,
rem   and the installers and web server copied to this folder.
rem The next build compiles everything again. Needs no Rust: it deletes the folders itself.
rem   clean.cmd --dry-run   only lists what would go
setlocal
cd /d "%~dp0"
set "FAIL=0"
set "DRY="
if /i "%~1"=="--dry-run" set "DRY=1"
for %%D in (web-dist src-tauri\gen src-tauri\target src-tauri\target-test xtask\target test\node_modules) do if exist "%%D\" call :folder "%%D"
for %%F in (MyOnul_*.exe MyOnul_*.msi MyOnul_*.dmg MyOnul_*.deb MyOnul_*.AppImage myonul-web.exe myonul-web) do if exist "%%F" call :file "%%F"
if "%FAIL%"=="1" (
  echo.
  echo Some items could not be removed. Is MyOnul or a build still running?
  exit /b 1
)
echo [clean] done.
exit /b 0

:folder
if defined DRY (echo [clean] would remove %~1 & exit /b 0)
rmdir /s /q "%~1" 2>nul
if exist "%~1\" (echo [clean] could not remove %~1 & set "FAIL=1") else echo [clean] removed %~1
exit /b 0

:file
if defined DRY (echo [clean] would remove %~1 & exit /b 0)
del /f /q "%~1" 2>nul
if exist "%~1" (echo [clean] could not remove %~1 & set "FAIL=1") else echo [clean] removed %~1
exit /b 0
