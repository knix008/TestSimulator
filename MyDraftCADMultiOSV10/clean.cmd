@echo off
rem Clean the project back to its sources: everything builds and test runs leave behind.
rem   dist, release, test-results, src-tauri\gen, the installers and web programs in this folder,
rem   the Rust build folders (target, src-tauri\target, xtask\target).
rem The next build compiles everything again. Needs no Rust: it deletes the folders itself.
setlocal
cd /d "%~dp0"
set "FAIL=0"
for %%D in (dist release test-results src-tauri\gen src-tauri\target xtask\target target) do (
  if exist "%%D\" (
    rem A virus scanner or a search index may hold a file for a moment: up to five tries.
    for /L %%N in (1,1,5) do if exist "%%D\" (
      if not "%%N"=="1" ping -n 3 127.0.0.1 >nul
      rmdir /s /q "%%D" 2>nul
    )
    if exist "%%D\" (
      echo [clean] could not remove all of %%D. Another program holds these files:
      dir /s /b /a-d "%%D" 2>nul
      set "FAIL=1"
    ) else echo [clean] removed %%D
  )
)
for %%F in (MyDraftCAD-*.exe MyDraftCAD-Web-*-linux MyDraftCAD-Web-*-mac MyDraftCAD-*.msi MyDraftCAD-*.dmg MyDraftCAD-*.deb MyDraftCAD-*.rpm MyDraftCAD-*.AppImage MyDraftCAD-*.zip) do (
  if exist "%%F" (
    del /f /q "%%F" 2>nul
    if exist "%%F" (echo [clean] could not remove %%F & set "FAIL=1") else echo [clean] removed %%F
  )
)
if "%FAIL%"=="1" (echo. & echo Failed: some items could not be removed. & echo Close MyDraftCAD and any build. If none is running, a virus scanner or a search index holds the files: & echo wait a little or restart Windows, then run clean again. & exit /b 1)
echo [clean] done.
exit /b 0
