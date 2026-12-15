@echo off
rem Remove what builds leave behind: target, the GUI's dist and buildinfo, test results, copied programs.
setlocal
cd /d "%~dp0"
if exist target rmdir /s /q target
if exist gui\dist rmdir /s /q gui\dist
if exist gui\buildinfo.js del /f /q gui\buildinfo.js
if exist test-results rmdir /s /q test-results
if exist mymeetserver.exe del /f /q mymeetserver.exe
del /f /q MyNetMeetingServer_*-setup.exe 2>nul
echo [clean] done.
