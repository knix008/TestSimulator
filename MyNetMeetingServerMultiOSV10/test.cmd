@echo off
rem Every test of the server: rust (unit and end-to-end over real sockets), warnings (build and clippy),
rem js (the GUI's modules), web (the browser admin console) and desktop (the server with its window).
rem   test.cmd [--only a,b] [--skip a,b] [--filter text] [--quick]
setlocal
cd /d "%~dp0"
cargo xtask test %*
exit /b %ERRORLEVEL%
