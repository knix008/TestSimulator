@echo off
rem Removes everything that builds and tests made: the folder target and the installers here.
rem Only the sources stay, so the next build compiles all of it again.
rem To keep the compiler's cache for a quick next build: cargo xtask clean
setlocal
cd /d "%~dp0" || exit /b 1
set "RC=0"
set "ANY="
if not exist target\ goto installers
rem A program started from there holds its file, so it ends first. The request to end goes to whichever
rem copy runs, so it is only sent when none is installed and running; that one is left alone.
powershell -NoProfile -Command "$in = (Get-Location).Path + '\target\'; $own = { Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($in, 'OrdinalIgnoreCase') } }; $all = @(Get-Process myfileexplorer -ErrorAction SilentlyContinue); $ours = @(& $own | Where-Object Name -eq myfileexplorer); $ours | ForEach-Object { Write-Host ('ending   ' + $_.Path) }; if ($ours.Count -and $ours.Count -eq $all.Count) { Start-Process $ours[0].Path '--quit' -Wait }; & $own | Stop-Process -Force"
rmdir /s /q target 2>nul
rem A virus scanner may hold a file for a moment.
if exist target\ ping -n 3 127.0.0.1 >nul & rmdir /s /q target 2>nul
set "ANY=1"
if exist target\ (
  echo in use   target: something in it is still open. Close it and try again.
  set "RC=1"
) else echo removed  target
:installers
for %%F in (MyFileExplorer_*.exe MyFileExplorer_*.dmg MyFileExplorer_*.deb MyFileExplorer_*.tar.gz) do (
  set "ANY=1"
  del /f /q "%%F" 2>nul
  if exist "%%F" (
    echo in use   %%F
    set "RC=1"
  ) else echo removed  %%F
)
if not defined ANY echo Nothing to clean.
rem Started by a double click, the window would close before anything could be read.
set "LINE=%CMDCMDLINE:"=%"
if not "%LINE:/c =%"=="%LINE%" if "%LINE:~-1%"==" " pause
exit /b %RC%
