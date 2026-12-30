@echo off
rem Cleans the project back to its sources: everything that builds and test runs leave behind.
rem   dist, release, test-results, src-tauri/gen, the installers and web zip in this folder,
rem   the Rust build folders (target, src-tauri/target, xtask/target) and public/hangulcore.wasm.
rem samples, assets and doc stay. The next build compiles everything again.
rem To keep the Rust build folders (faster next build): cargo xtask clean
setlocal
cd /d "%~dp0" || exit /b 1
set "FAIL=0"
for %%D in (dist release test-results src-tauri\gen src-tauri\target xtask\target target) do (
  if exist "%%D\" (
    rmdir /s /q "%%D" 2>nul
    if exist "%%D\" (echo [clean] could not remove %%D ^(is the program or a build still running?^) & set "FAIL=1") else echo [clean] removed %%D
  )
)
for %%F in (public\hangulcore.wasm MyHangulDocs-*.exe MyHangulDocs-*.msi MyHangulDocs-*.dmg MyHangulDocs-*.deb MyHangulDocs-*.rpm MyHangulDocs-*.AppImage MyHangulDocs-*.zip) do (
  if exist "%%F" (
    del /f /q "%%F" 2>nul
    if exist "%%F" (echo [clean] could not remove %%F & set "FAIL=1") else echo [clean] removed %%F
  )
)
if "%FAIL%"=="1" (echo. & echo Failed: some items could not be removed. & exit /b 1)
echo [clean] done.
exit /b 0
