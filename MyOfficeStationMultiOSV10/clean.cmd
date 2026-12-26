@echo off
rem Clean the project back to its sources, main program and camera program alike: everything builds and test runs leave behind.
rem   dist, dist-camera, release, test-results, src-tauri\gen, src-tauri\binaries, camera\app\gen, the installers and programs built into this folder,
rem   the Rust build folders (target, src-tauri\target, xtask\target).
rem Your data stays: the station-data and controller-data folders are never touched.
rem The next build compiles everything again. Needs no Rust: it deletes the folders itself.
setlocal
cd /d "%~dp0"
set "FAIL=0"
for %%D in (dist dist-camera release test-results src-tauri\gen src-tauri\binaries src-tauri\target camera\app\gen camera\target xtask\target target) do (
  if exist "%%D\" (
    rmdir /s /q "%%D" 2>nul
    if exist "%%D\" (echo [clean] could not remove %%D ^(is the app or a build still running?^) & set "FAIL=1") else echo [clean] removed %%D
  )
)
for %%F in (MyOfficeStation-*.exe MyOfficeStation-Web-*-linux MyOfficeStation-Web-*-mac MyOfficeStation-Server-*-linux MyOfficeStation-Server-*-mac MyOfficeStation-Camera-*-linux MyOfficeStation-Camera-*-mac MyOfficeStation-Controller-*-linux MyOfficeStation-Controller-*-mac MyOfficeStation-*.msi MyOfficeStation-*.dmg MyOfficeStation-*.deb MyOfficeStation-*.rpm MyOfficeStation-*.AppImage MyOfficeStation-*.zip) do (
  if exist "%%F" (
    del /f /q "%%F" 2>nul
    if exist "%%F" (echo [clean] could not remove %%F & set "FAIL=1") else echo [clean] removed %%F
  )
)
if "%FAIL%"=="1" (echo. & echo Failed: some items could not be removed. & exit /b 1)
echo [clean] done.
exit /b 0
