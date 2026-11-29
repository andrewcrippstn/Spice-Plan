@echo off
cd /d "%~dp0"
set "OUT=dist\splice-plan-v8.html"

set "PY="
py -3 --version >nul 2>&1 && set "PY=py -3"
if not defined PY python --version >nul 2>&1 && set "PY=python"
if not defined PY goto nopython

%PY% build.py --out "%OUT%"
if errorlevel 1 goto buildfail

node --version >nul 2>&1
if errorlevel 1 goto nonode
node tests\smoke.js "%OUT%"
if errorlevel 1 goto testfail
goto open

:nonode
echo Node.js not found, tests skipped.
goto open

:testfail
echo TESTS FAILED
pause

:open
start "" "%~dp0%OUT%"
exit /b 0

:nopython
echo Python 3 was not found. Install it from https://www.python.org/downloads/ and tick "Add python.exe to PATH".
pause
exit /b 1

:buildfail
echo BUILD FAILED
pause
exit /b 1
