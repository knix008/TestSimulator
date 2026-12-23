@echo off
rem Clean the project back to its sources: everything builds and test runs leave behind.
rem   dist, release, test-results, src-tauri\gen, the installers and web programs in this folder,
rem   the Rust build folders (target, src-tauri\target, xtask\target).
rem The next build compiles everything again. Needs no Rust: it deletes the folders itself.
setlocal
cd /d "%~dp0"
set "FAIL=0"
for %%D in (dist release test-results src-tauri\gen src-tauri\target xtask\target target node_modules) do (
  if exist "%%D\" (
    rmdir /s /q "%%D" 2>nul
    if exist "%%D\" (echo [clean] could not remove %%D ^(is the app or a build still running?^) & set "FAIL=1") else echo [clean] removed %%D
  )
)
for %%F in (MySecurityChecker-*.exe MySecurityChecker-*.msi MySecurityChecker-*.dmg MySecurityChecker-*.deb MySecurityChecker-*.rpm MySecurityChecker-*.AppImage MySecurityChecker-*.zip) do (
  if exist "%%F" (
    del /f /q "%%F" 2>nul
    if exist "%%F" (echo [clean] could not remove %%F & set "FAIL=1") else echo [clean] removed %%F
  )
)
if "%FAIL%"=="1" (echo. & echo Failed: some items could not be removed. & exit /b 1)
echo [clean] done.
exit /b 0
