@echo off
title Dreamline Paper Checker - keep this window open
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 goto nonode
node scripts\start-app.js
if errorlevel 1 pause
exit /b

:nonode
echo.
echo This computer needs Node.js first. A web page will open now.
echo Download the LTS version, install it, and open this file again.
echo.
start "" https://nodejs.org/en/download
pause
