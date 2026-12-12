@echo off
rem Clean the project back to its sources: everything builds and test runs leave behind.
rem   target (all Rust builds), dist, test-results, src-tauri\gen, buildinfo.js,
rem   and the installers, window-less servers and web zip copied to this folder.
rem The next build compiles everything again. Needs no Rust: it deletes the files itself.
rem Close MyNetMeetingClient first: a running app keeps its files locked.
setlocal
cd /d "%~dp0"
set "FAIL=0"
for %%D in (target dist release test-results src-tauri\gen src-tauri\target xtask\target) do (
  if exist "%%D\" (
    rmdir /s /q "%%D" 2>nul
    if exist "%%D\" (echo [clean] could not remove %%D ^(is the app or a build still running?^) & set "FAIL=1") else echo [clean] removed %%D
  )
)
for %%F in (buildinfo.js MyNetMeetingClient_*.exe MyNetMeetingClient_*.msi MyNetMeetingClient*.dmg MyNetMeetingClient*.deb MyNetMeetingClient*.rpm MyNetMeetingClient*.AppImage MyNetMeetingClient-Web_*.zip mynetmeeting-headless_*) do (
  if exist "%%F" (
    del /f /q "%%F" 2>nul
    if exist "%%F" (echo [clean] could not remove %%F & set "FAIL=1") else echo [clean] removed %%F
  )
)
if "%FAIL%"=="1" (echo. & echo Failed: some items could not be removed. & exit /b 1)
echo [clean] done.
exit /b 0
